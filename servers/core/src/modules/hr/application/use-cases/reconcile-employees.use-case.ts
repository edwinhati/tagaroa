import { Inject, Injectable, Logger } from "@nestjs/common";

import {
  EMPLOYEE_LINKS,
  type EmployeeLinkRepository,
} from "../../domain/repositories/employee-link.repository";
import {
  EMPLOYEE_SOURCE,
  type EmployeeSource,
} from "../../domain/repositories/employee-source.port";
import { SyncDepartmentsUseCase } from "./sync-departments.use-case";
import { SyncEmployeeUseCase } from "./sync-employee.use-case";

/**
 * Why a pass that threw failed, as the admin console shows it. Only the Frappe client's
 * own messages are shown, without their query string: any other error, a database one
 * above all, can echo the rows it was handling.
 */
const reasonOf = (error: unknown) =>
  error instanceof Error && error.message.startsWith("Frappe ")
    ? `${error.message.split("?")[0]}.`
    : "The pass stopped before it finished; core's log has the reason.";

/**
 * Every department, then every HR record, once. It catches what a webhook missed and the relieving
 * dates that have arrived since. One bad record is logged and skipped. How the pass went is
 * recorded for the admin console.
 */
@Injectable()
export class ReconcileEmployeesUseCase {
  private readonly logger = new Logger(ReconcileEmployeesUseCase.name);

  constructor(
    @Inject(EMPLOYEE_SOURCE) private readonly source: EmployeeSource,
    private readonly sync: SyncEmployeeUseCase,
    private readonly departments: SyncDepartmentsUseCase,
    @Inject(EMPLOYEE_LINKS) private readonly links: EmployeeLinkRepository,
  ) {}

  async execute(): Promise<void> {
    let problems: string[];
    try {
      problems = await this.pass();
    } catch (error) {
      // The reason `reasonOf` points to. The job logs one fixed sentence, and an
      // error's message can echo rows, so only its kind is written.
      this.logger.error(
        `The HR pass stopped: ${error instanceof Error ? error.name : typeof error}`,
      );
      await this.links.recordPass(reasonOf(error));
      throw error;
    }
    await this.links.recordPass(problems.join(" ") || null);
  }

  /** What went wrong without stopping the pass, as sentences; none when nothing did. */
  private async pass(): Promise<string[]> {
    const problems: string[] = [];
    // Units first, so this pass places people in departments created since the last.
    // A failure here must not stop joiners and leavers.
    await this.departments.execute().catch((error: unknown) => {
      this.logger.error(`Could not sync departments: ${String(error)}`);
      problems.push(
        "Departments could not be synced, so no unit was added or renamed.",
      );
    });
    const tally = { failed: 0, issue: 0, none: 0, offboard: 0 };
    for (const employee of await this.source.employees()) {
      const action = await this.sync.execute(employee).catch(() => {
        this.logger.error(`Could not sync ${employee.name}`);
        return { kind: "failed" as const };
      });
      tally[action.kind] += 1;
    }
    const total = tally.issue + tally.offboard + tally.none + tally.failed;
    // One line per pass, so a quiet log still shows the pass ran.
    this.logger.log(
      `Reconciled ${total} employees: ` +
        `${tally.issue} issued, ${tally.offboard} offboarded, ${tally.failed} failed`,
    );
    if (tally.failed > 0)
      problems.push(
        `${tally.failed} of ${total} employee records could not be synced; core's log names them.`,
      );
    return problems;
  }
}
