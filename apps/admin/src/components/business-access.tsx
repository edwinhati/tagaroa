import { AppTrail, Page } from "@repo/shell/app-shell";
import { Button } from "@repo/ui/components/button";
import { NativeSelect } from "@repo/ui/components/native-select";
import { Link } from "@tanstack/react-router";
import { type ReactNode } from "react";

const VIEWS = [
  { label: "Assignments", to: "/identity-access/business-access/assignments" },
  { label: "Roles", to: "/identity-access/business-access/roles" },
] as const;

/** The frame both business access pages share: the header, and the switch between them. */
export function BusinessAccessPage({
  actions,
  children,
}: {
  actions: ReactNode;
  children: ReactNode;
}) {
  return (
    <Page
      actions={<div className="gap-2 flex">{actions}</div>}
      breadcrumb={
        <AppTrail
          items={[
            { label: "Identity & access", to: "/identity-access" },
            { label: "Business access" },
          ]}
        />
      }
      description="Explicit permissions inside a subsidiary or team. Titles never grant access."
      title="Business access"
    >
      <nav aria-label="Business access views" className="mb-1">
        <div className="gap-1 flex">
          {VIEWS.map((view) => (
            // A ghost button, so the switch takes the system focus ring and,
            // on touch, the 44px control height. The router sets aria-current
            // on the current view, which the muted tone fills.
            <Button
              data-tone="muted"
              key={view.to}
              nativeButton={false}
              render={<Link to={view.to} />}
              size="sm"
              variant="ghost"
            >
              {view.label}
            </Button>
          ))}
        </div>
      </nav>
      {children}
    </Page>
  );
}

export function FieldSelect({
  label,
  value,
  onChange,
  children,
}: {
  children: ReactNode;
  label: string;
  onChange: (value: string) => void;
  value: string;
}) {
  return (
    <label className="gap-2 text-sm font-medium grid">
      {label}
      <NativeSelect
        className="w-full"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        {children}
      </NativeSelect>
    </label>
  );
}
