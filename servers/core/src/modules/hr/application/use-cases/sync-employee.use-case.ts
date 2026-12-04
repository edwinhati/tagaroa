import { Inject, Injectable, Logger } from "@nestjs/common";

import {
  ACCOUNT_LIFECYCLE,
  type AccountLifecycle,
  type AccountState,
} from "../../../auth/account-lifecycle.facade";
import {
  ORG_STRUCTURE,
  type OrgStructure,
} from "../../../auth/org-structure.facade";
import {
  POSITION_SOURCE,
  type PositionSource,
  type SourcedPosition,
} from "../../../directory/application/position-source.facade";
import {
  type Action,
  decide,
  type Employee,
  type Placement,
} from "../../domain/employee";
import {
  EMPLOYEE_LINKS,
  type EmployeeLinkRepository,
} from "../../domain/repositories/employee-link.repository";
import {
  EMPLOYEE_SOURCE,
  type EmployeeSource,
} from "../../domain/repositories/employee-source.port";

const SOURCE = "Frappe HR";
const CONFLICT = "Its company email belongs to another record's account";
const PRIVILEGED =
  "Its account is privileged; a super-admin offboards it by hand";

/**
 * Brings one account in step with one HR record: a joiner is issued an account,
 * a leaver is offboarded on their relieving date, and anything else is left
 * alone.
 *
 * The account is found through the link first. Without one, an account already
 * holding the company email is adopted and linked — that is how accounts issued
 * by hand before HR existed are taken over — unless it is linked to a different
 * record, which is reported rather than guessed at. A privileged account is
 * never adopted or retired: whoever can edit HR is not vetted to remove an
 * administrator, so that stays a super-admin's act.
 *
 * Calls take turns. A webhook and the hourly pass can name the same joiner at
 * once, and two issues of one address would fail on the second.
 * ponytail: turns are per process. Run the pass in one replica, or take an
 * advisory lock, before the core service scales out.
 */
@Injectable()
export class SyncEmployeeUseCase {
  private readonly logger = new Logger(SyncEmployeeUseCase.name);
  private turn: Promise<unknown> = Promise.resolve();

  constructor(
    @Inject(EMPLOYEE_SOURCE) private readonly source: EmployeeSource,
    @Inject(EMPLOYEE_LINKS) private readonly links: EmployeeLinkRepository,
    @Inject(ACCOUNT_LIFECYCLE) private readonly accounts: AccountLifecycle,
    @Inject(ORG_STRUCTURE) private readonly org: OrgStructure,
    @Inject(POSITION_SOURCE) private readonly positions: PositionSource,
  ) {}

  /**
   * `today` is a UTC date. ponytail: a relieving date applies up to a day early
   * or late for staff far from UTC; keep a timezone per subsidiary if it matters.
   */
  execute(
    employee: Employee | string,
    today = new Date().toISOString().slice(0, 10),
  ): Promise<Action> {
    const run = this.turn.then(() => this.apply(employee, today));
    this.turn = run.catch(() => undefined);
    return run;
  }

  /**
   * A name is what a webhook carries. The record is re-read from the source,
   * so a forged or replayed webhook can only cause a re-read.
   *
   * A record is what the hourly pass carries, listed before anyone's turn. HR may
   * have changed it since, and a webhook applied that, so one that would change
   * anything is re-read too.
   */
  private async apply(
    named: Employee | string,
    today: string,
  ): Promise<Action> {
    const employee =
      typeof named === "string" ? await this.source.employee(named) : named;
    if (!employee) return { kind: "none" };
    const match = await this.account(employee);
    if (typeof match === "string") return this.skip(employee, match);
    const { account: found, adopts } = match;
    const action = decide(employee, found, today);
    if (action.kind === "offboard" && found?.privileged)
      return this.skip(employee, PRIVILEGED);
    // Suspended and privileged accounts are never placed (ADR 0005), nor given a position.
    const placeable =
      employee.status === "Active" &&
      (found ? !found.banned && !found.privileged : action.kind === "issue");
    const move = placeable ? await this.move(employee) : null;
    if (
      typeof named !== "string" &&
      (adopts ||
        move ||
        action.kind !== "none" ||
        (await this.positionChanges(employee, placeable ? found : null)))
    )
      return this.apply(employee.name, today);

    if (adopts && found) await this.links.link(employee.name, found.id);
    if (action.kind === "none" && action.reason)
      this.logger.log(`${employee.name}: ${action.reason}`);
    if (action.kind === "offboard" && found) {
      // Offboarding drops every membership, so a rehire is placed afresh. Forgotten
      // first: a retire that fails is tried again next pass, this would not be.
      await this.links.setPlacement(employee.name, null);
      await this.accounts.retire(
        found.id,
        `Left per ${SOURCE} ${employee.name}` +
          (employee.relievingDate
            ? `, relieved ${employee.relievingDate}`
            : ""),
      );
    }
    const accountId =
      action.kind === "issue" ? await this.issue(employee) : found?.id;
    if (move && accountId) {
      await this.org.place(
        accountId,
        move.to,
        move.from,
        `${SOURCE} ${employee.name}`,
      );
      await this.links.setPlacement(employee.name, move.to);
    }
    if (placeable && accountId) {
      const position = await this.position(employee, accountId);
      if (position) await this.positions.set(position);
    }
    return action;
  }

  /**
   * Whether the record would change an account's position, which a record the
   * pass listed must not do without a re-read: a title a webhook set since would
   * be put back to the listed one.
   */
  private async positionChanges(
    employee: Employee,
    account: AccountState | null,
  ): Promise<boolean> {
    const position = account && (await this.position(employee, account.id));
    return position ? this.positions.differs(position) : false;
  }

  /**
   * Designation and Reports To → their position in the subsidiary HR placed them in,
   * while their company is the one synced into it.
   * HR owns that position: an administrator's edit is replaced on the next pass. A
   * record with no designation leaves the position alone, and a manager with no
   * account yet is set once they have one.
   */
  private async position(
    employee: Employee,
    userId: string,
  ): Promise<SourcedPosition | null> {
    if (!employee.designation || !employee.company) return null;
    const placed = await this.links.placement(employee.name);
    // Only in the subsidiary their company is synced into now: a move to a company
    // that is not synced leaves them placed where they were, not titled there anew.
    const syncedInto = (await this.links.subsidiaries()).get(employee.company);
    if (!placed || placed.organizationId !== syncedInto) return null;
    return {
      managerUserId: employee.reportsTo
        ? await this.links.accountFor(employee.reportsTo)
        : null,
      organizationId: placed.organizationId,
      source: `${SOURCE} ${employee.name}`,
      title: employee.designation,
      userId,
    };
  }

  /**
   * Company and department → subsidiary and unit (ADR 0005), or null when HR has
   * already put them there. A company that is not synced leaves the person where
   * they are. A move leaves only where HR last put them; memberships an
   * administrator added by hand stay.
   */
  private async move(
    employee: Employee,
  ): Promise<{ from: Placement | null; to: Placement } | null> {
    const organizationId =
      employee.company &&
      (await this.links.subsidiaries()).get(employee.company);
    if (!organizationId) return null;
    const teamId = employee.department
      ? await this.links.unitFor(employee.department, organizationId)
      : null;
    const from = await this.links.placement(employee.name);
    return from?.organizationId === organizationId && from.teamId === teamId
      ? null
      : { from, to: { organizationId, teamId } };
  }

  private skip(employee: Employee, reason: string): Action {
    this.logger.log(`${employee.name}: ${reason}`);
    return { kind: "none", reason };
  }

  /**
   * The account for the record, and whether taking it adopts one not linked yet,
   * or why none may be taken.
   */
  private async account(
    employee: Employee,
  ): Promise<{ account: AccountState | null; adopts: boolean } | string> {
    const linked = await this.links.accountFor(employee.name);
    if (linked)
      return { account: await this.accounts.byId(linked), adopts: false };

    const holder = employee.companyEmail
      ? await this.accounts.byEmail(employee.companyEmail)
      : null;
    if (!holder) return { account: null, adopts: false };
    const owner = await this.links.employeeFor(holder.id);
    if (owner)
      return owner === employee.name
        ? { account: holder, adopts: false }
        : CONFLICT;
    return holder.privileged ? PRIVILEGED : { account: holder, adopts: true };
  }

  private async issue(employee: Employee): Promise<string> {
    const email = employee.companyEmail!;
    const issued = await this.accounts.issue({
      email,
      name: employee.displayName ?? email,
      personalEmail: employee.personalEmail!,
      source: `${SOURCE} ${employee.name}`,
    });
    // If this fails the account still exists; the next pass adopts it by email.
    await this.links.link(employee.name, issued.id);
    if (!issued.onboardingQueued)
      this.logger.warn(
        `${employee.name}: account issued but onboarding was not queued; reissue the password`,
      );
    return issued.id;
  }
}
