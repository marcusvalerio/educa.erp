"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { AlertTriangle, Bell, Building2, Check, ChevronsUpDown, Info, KeyRound, Landmark, LayoutGrid, LogOut, MapPin, Monitor, Moon, Search, Settings2, Sun } from "lucide-react";
import { cn } from "@/lib/cn";
import { Avatar, Segmented } from "@/components/ui/Controls";
import { Kbd } from "@/components/ui/Feedback";
import { Tooltip } from "@/components/ui/Tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/Menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/Popover";
import { useTheme } from "@/components/theme/ThemeProvider";
import { initials } from "@/lib/navigation/access";
import { apiGet } from "@/lib/api-client";
import { useSession } from "./SessionProvider";
import { useLogout } from "@/components/auth/LogoutButton";
import { AboutDialog } from "./AboutDialog";
import { ChangePasswordDialog } from "@/components/auth/ChangePasswordDialog";

type Variant = "default" | "platform";

const iconButton = (variant: Variant) =>
  cn(
    "inline-flex h-8 w-8 items-center justify-center rounded-md transition-colors focus-visible:outline-2 focus-visible:outline-ring",
    variant === "platform"
      ? "text-platform-muted hover:bg-platform-hover hover:text-platform-foreground"
      : "text-muted-foreground hover:bg-surface-hover hover:text-foreground"
  );

// ------------------------------------------------------------ busca
// No desktop a busca mora no topo da navegação (sempre à mão, sem competir
// com a trilha); no mobile vira o ícone do cabeçalho.
export function SidebarSearch({ onOpen, variant = "default" }: { onOpen: () => void; variant?: Variant }) {
  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        "flex h-8 w-full items-center gap-2 rounded-md border px-2.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:outline-ring",
        variant === "platform"
          ? "border-platform-border bg-platform-hover text-platform-muted hover:text-platform-foreground"
          : "border-border-subtle bg-surface/70 text-subtle-foreground shadow-xs hover:border-border hover:bg-surface hover:text-muted-foreground"
      )}
    >
      <Search size={14} aria-hidden />
      <span className="flex-1 truncate">Buscar ou ir para…</span>
      <Kbd className={variant === "platform" ? "border-platform-border bg-platform text-platform-muted" : "bg-surface"}>Ctrl K</Kbd>
    </button>
  );
}

export function SearchTrigger({ onOpen, variant = "default" }: { onOpen: () => void; variant?: Variant }) {
  return (
    <>
      <button
        type="button"
        onClick={onOpen}
        className={cn(
          "hidden h-8 w-full max-w-xs items-center gap-2 rounded-md border px-2.5 text-left text-sm transition-colors md:flex",
          variant === "platform"
            ? "border-platform-border bg-platform-hover text-platform-muted hover:text-platform-foreground"
            : "border-border bg-surface-muted text-subtle-foreground hover:border-border-strong hover:text-muted-foreground"
        )}
      >
        <Search size={14} aria-hidden />
        <span className="flex-1 truncate">Ir para...</span>
        <Kbd className={variant === "platform" ? "border-platform-border bg-platform text-platform-muted" : ""}>Ctrl K</Kbd>
      </button>
      <button type="button" onClick={onOpen} aria-label="Buscar" className={cn(iconButton(variant), "md:hidden")}>
        <Search size={17} />
      </button>
    </>
  );
}

// ------------------------------------------------------------ tema
export function ThemeToggle({ variant = "default" }: { variant?: Variant }) {
  const { preference, resolved, setPreference } = useTheme();
  const Icon = preference === "system" ? Monitor : resolved === "dark" ? Moon : Sun;
  return (
    <DropdownMenu>
      <Tooltip content="Tema">
        <DropdownMenuTrigger aria-label="Alterar tema" className={iconButton(variant)}>
          <Icon size={16} />
        </DropdownMenuTrigger>
      </Tooltip>
      <DropdownMenuContent className="w-44">
        <DropdownMenuLabel>Tema</DropdownMenuLabel>
        {(
          [
            ["light", "Claro", Sun],
            ["dark", "Escuro", Moon],
            ["system", "Sistema", Monitor],
          ] as const
        ).map(([value, label, ItemIcon]) => (
          <DropdownMenuItem key={value} onSelect={() => setPreference(value)}>
            <ItemIcon size={14} />
            {label}
            {preference === value && <Check size={14} className="ml-auto !text-foreground" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------ unidade
// Só lista as unidades que o banco devolveu como acessíveis. Com uma única
// unidade, é apenas contexto (sem seletor).
export function UnitSwitcher() {
  const { data, branchId, setBranchId } = useSession();
  const branches = data?.tenant?.branches ?? [];
  if (!data?.tenant) return null;
  const current = branches.find((b) => b.id === branchId);
  const label = current ? current.name : branches.length === 0 ? "Sem unidade vinculada" : "Todas as unidades";

  // Sem unidade vinculada: o Início já explica; o cabeçalho não repete.
  if (branches.length === 0) return null;
  if (branches.length === 1) {
    return (
      <span className="hidden max-w-48 items-center gap-1.5 truncate text-sm text-muted-foreground lg:flex" title="Unidade">
        <MapPin size={14} className="shrink-0 text-subtle-foreground" aria-hidden />
        <span className="truncate">{label}</span>
      </span>
    );
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="hidden h-8 max-w-56 items-center gap-1.5 rounded-md border border-border-subtle bg-surface px-2 text-sm text-foreground shadow-xs transition-colors hover:border-border focus-visible:outline-2 focus-visible:outline-ring lg:flex"
        aria-label={`Unidade em foco: ${label}`}
      >
        <MapPin size={14} className="shrink-0 text-subtle-foreground" aria-hidden />
        <span className="truncate">{label}</span>
        <ChevronsUpDown size={13} className="shrink-0 text-subtle-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel>Unidades acessíveis</DropdownMenuLabel>
        <DropdownMenuItem onSelect={() => setBranchId(null)}>
          Todas as unidades
          {branchId === null && <Check size={14} className="ml-auto !text-foreground" />}
        </DropdownMenuItem>
        <DropdownMenuSeparator />
        {branches.map((branch) => (
          <DropdownMenuItem key={branch.id} onSelect={() => setBranchId(branch.id)}>
            <span className="w-12 shrink-0 font-mono text-2xs text-subtle-foreground">{branch.code}</span>
            <span className="truncate">{branch.name}</span>
            {branchId === branch.id && <Check size={14} className="ml-auto !text-foreground" />}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

// ------------------------------------------------------------ notificações
// Sino: alertas calculados na hora (/api/alerts: contas vencendo/vencidas,
// pedidos atrasados, estoque abaixo do mínimo, notas a emitir) + aprovações
// de workflow atribuídas ao usuário. Atualiza a cada 2 minutos.
type PendingApproval = {
  approval_id: string;
  workflow_name: string;
  step_name: string;
  entity_type: string;
  due_at: string | null;
  started_at: string;
};
type AlertItem = { id: string; kind: "overdue" | "due_soon" | "late" | "low_stock" | "pending"; title: string; detail: string; href: string };

const ALERT_TONE: Record<AlertItem["kind"], string> = {
  overdue: "bg-danger-fg",
  late: "bg-danger-fg",
  due_soon: "bg-accent",
  pending: "bg-accent",
  low_stock: "bg-subtle-foreground",
};

export function NotificationsButton() {
  const { can } = useSession();
  const approvalsAllowed = can("workflow.view");
  const [alerts, setAlerts] = useState<AlertItem[] | null>(null);
  const [approvals, setApprovals] = useState<PendingApproval[]>([]);
  const [failed, setFailed] = useState(false);
  const [now] = useState(() => Date.now());

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      apiGet<AlertItem[]>("/api/alerts")
        .then((data) => {
          if (cancelled) return;
          setAlerts(Array.isArray(data) ? data : []);
          setFailed(false);
        })
        .catch(() => !cancelled && setFailed(true));
      if (approvalsAllowed)
        apiGet<PendingApproval[]>("/api/approvals/pending")
          .then((data) => !cancelled && setApprovals(Array.isArray(data) ? data : []))
          .catch(() => {});
    };
    load();
    const timer = setInterval(load, 120_000);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [approvalsAllowed]);

  const [dismissed, setDismissed] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      return new Set(JSON.parse(sessionStorage.getItem(DISMISSED_KEY) ?? "[]") as string[]);
    } catch {
      return new Set();
    }
  });
  const dismiss = (ids: string[]) =>
    setDismissed((prev) => {
      const next = new Set([...prev, ...ids]);
      try {
        sessionStorage.setItem(DISMISSED_KEY, JSON.stringify([...next]));
      } catch {}
      return next;
    });
  const popups = (alerts ?? []).filter((a) => !dismissed.has(a.id));

  const urgent = (alerts ?? []).filter((a) => a.kind === "overdue" || a.kind === "late").length;
  const count = (alerts?.length ?? 0) + approvals.length;
  return (
    <>
    <AlertPopups items={popups} onDismiss={dismiss} />
    <Popover>
      <PopoverTrigger aria-label={count > 0 ? `Notificações: ${count}` : "Notificações"} className={cn(iconButton("default"), "relative")}>
        <Bell size={16} />
        {count > 0 && (
          <span
            className={cn(
              "absolute top-1 right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full px-0.5 text-[9px] font-semibold tabular-nums ring-2 ring-background",
              urgent > 0 ? "bg-danger-fg text-white" : "bg-accent text-warning-contrast"
            )}
          >
            {count > 9 ? "9+" : count}
          </span>
        )}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-96 max-w-[calc(100vw-1rem)] p-0">
        <div className="border-b border-border-subtle px-3.5 py-3">
          <p className="text-sm font-semibold tracking-title">Notificações</p>
          <p className="text-xs text-subtle-foreground">Vencimentos, atrasos, estoque baixo, notas a emitir e aprovações.</p>
        </div>
        <div className="max-h-96 overflow-y-auto">
          {failed && alerts === null ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Não foi possível carregar as notificações.</p>
          ) : alerts === null ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Carregando...</p>
          ) : count === 0 ? (
            <p className="px-3 py-6 text-center text-sm text-muted-foreground">Nada pendente. Tudo em dia.</p>
          ) : (
            <ul className="divide-y divide-border-subtle">
              {alerts.map((a) => (
                <li key={a.id}>
                  <Link href={a.href} className="flex gap-2.5 px-3 py-2.5 hover:bg-surface-hover">
                    <span className={cn("mt-1.5 h-2 w-2 shrink-0 rounded-full", ALERT_TONE[a.kind])} aria-hidden />
                    <span className="min-w-0">
                      <span className="block text-sm text-foreground">{a.title}</span>
                      <span className="block text-xs text-muted-foreground tabular-nums">{a.detail}</span>
                    </span>
                  </Link>
                </li>
              ))}
              {approvals.map((item) => {
                const overdue = item.due_at ? new Date(item.due_at).getTime() < now : false;
                return (
                  <li key={item.approval_id} className="px-3 py-2.5">
                    <p className="text-sm text-foreground">Aprovação: {item.step_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {item.workflow_name} · {item.entity_type}
                    </p>
                    {item.due_at && (
                      <p className={cn("mt-0.5 text-2xs tabular-nums", overdue ? "text-danger-fg" : "text-subtle-foreground")}>
                        {overdue ? "Prazo vencido em " : "Prazo: "}
                        {new Date(item.due_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}
                      </p>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </PopoverContent>
    </Popover>
    </>
  );
}

const DISMISSED_KEY = "atlas-alertas-dispensados";
const POPUP_STYLE: Record<AlertItem["kind"], { box: string; label: string }> = {
  overdue: { box: "border-danger-fg/50 bg-danger-bg", label: "Vencido" },
  late: { box: "border-danger-fg/50 bg-danger-bg", label: "Atrasado" },
  due_soon: { box: "border-accent/60 bg-surface", label: "Vence em breve" },
  pending: { box: "border-accent/60 bg-surface", label: "Pendente" },
  low_stock: { box: "border-border bg-surface", label: "Estoque baixo" },
};

// Caixas que aparecem no canto da tela ao entrar no sistema (e quando surge
// algo novo). "Dispensar" esconde até o fim da sessão do navegador; o aviso
// continua no sino enquanto a pendência existir.
function AlertPopups({ items, onDismiss }: { items: AlertItem[]; onDismiss: (ids: string[]) => void }) {
  if (items.length === 0) return null;
  const shown = items.slice(0, 3);
  const rest = items.length - shown.length;
  return (
    <div role="region" aria-label="Avisos" className="fixed right-4 bottom-4 z-50 flex w-[22rem] max-w-[calc(100vw-2rem)] flex-col gap-2">
      {shown.map((a) => {
        const st = POPUP_STYLE[a.kind];
        return (
          <div key={a.id} role="alert" className={cn("rounded-lg border p-3 shadow-lg", st.box)}>
            <div className="flex items-start gap-2">
              <AlertTriangle size={16} className={cn("mt-0.5 shrink-0", a.kind === "overdue" || a.kind === "late" ? "text-danger-fg" : "text-muted-foreground")} aria-hidden />
              <div className="min-w-0 flex-1">
                <p className="text-2xs font-semibold tracking-wide text-muted-foreground uppercase">{st.label}</p>
                <p className="text-sm font-medium text-foreground">{a.title}</p>
                <p className="text-xs text-muted-foreground tabular-nums">{a.detail}</p>
                <div className="mt-2 flex gap-3 text-xs">
                  <Link href={a.href} onClick={() => onDismiss([a.id])} className="font-medium text-foreground underline underline-offset-2">
                    Abrir
                  </Link>
                  <button type="button" onClick={() => onDismiss([a.id])} className="text-muted-foreground hover:text-foreground">
                    Dispensar
                  </button>
                </div>
              </div>
            </div>
          </div>
        );
      })}
      {rest > 0 && (
        <div className="flex items-center justify-between rounded-lg border border-border bg-surface px-3 py-2 text-xs shadow-lg">
          <span className="text-muted-foreground">Mais {rest} aviso{rest > 1 ? "s" : ""} no sino 🔔</span>
          <button type="button" onClick={() => onDismiss(items.map((i) => i.id))} className="font-medium text-foreground hover:underline">
            Dispensar todos
          </button>
        </div>
      )}
    </div>
  );
}

// ------------------------------------------------------------ perfil
type UserMenuProps = {
  variant?: Variant;
  adminHref?: string | null;
  platformHref?: string | null;
  erpHref?: string | null;
};

export function UserMenu({ variant = "default", adminHref, platformHref, erpHref }: UserMenuProps) {
  const { data } = useSession();
  const { preference, setPreference } = useTheme();
  const tenant = data?.tenant;
  const name = tenant?.user.name ?? data?.platform?.name ?? data?.authUser.email ?? "Usuário";
  const email = tenant?.user.email ?? data?.platform?.email ?? data?.authUser.email ?? "";
  const subtitle =
    variant === "platform"
      ? `Platform ${data?.platform?.role === "OWNER" ? "Owner" : "Admin"}`
      : [tenant?.position?.name, tenant?.department?.name].filter(Boolean).join(" · ") || tenant?.roles[0]?.name || tenant?.company.name || "";

  // O <form> de saída fica fora do conteúdo do menu (ver useLogout).
  const { logout, form: logoutForm } = useLogout();
  const [aboutOpen, setAboutOpen] = useState(false);
  const [passwordOpen, setPasswordOpen] = useState(false);

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          className={cn(
            "flex h-9 items-center gap-2 rounded-md py-0.5 pr-1.5 pl-0.5 transition-colors focus-visible:outline-2 focus-visible:outline-ring",
            variant === "platform" ? "hover:bg-platform-hover" : "hover:bg-surface-hover"
          )}
          aria-label={`Conta: ${name}`}
        >
          <Avatar name={name} initials={initials(name)} tone={variant === "platform" ? "platform" : "default"} className="h-7 w-7" />
          <span className="hidden min-w-0 text-left leading-tight xl:block">
            <span className={cn("block max-w-40 truncate text-sm font-medium", variant === "platform" ? "text-platform-foreground" : "text-foreground")}>{name}</span>
            {subtitle && (
              <span className={cn("block max-w-40 truncate text-2xs", variant === "platform" ? "text-platform-muted" : "text-subtle-foreground")}>{subtitle}</span>
            )}
          </span>
        </DropdownMenuTrigger>
        <DropdownMenuContent className="w-72">
          <div className="flex items-center gap-2.5 px-2 py-2">
            <Avatar name={name} initials={initials(name)} tone={variant === "platform" ? "platform" : "default"} />
            <div className="min-w-0">
              <p className="truncate text-sm font-medium">{name}</p>
              <p className="truncate text-xs text-subtle-foreground">{email}</p>
            </div>
          </div>
          {tenant && (
            <div className="mx-2 mb-1 rounded-md border border-border-subtle bg-surface-muted px-2.5 py-2 text-xs">
              <p className="flex items-center gap-1.5 font-medium text-foreground">
                <Building2 size={12} className="text-subtle-foreground" /> {tenant.company.name}
              </p>
              {(tenant.department || tenant.position) && (
                <p className="mt-0.5 text-subtle-foreground">{[tenant.department?.name, tenant.position?.name].filter(Boolean).join(" · ")}</p>
              )}
              {tenant.roles.length > 0 && <p className="mt-0.5 text-subtle-foreground">Papéis: {tenant.roles.map((r) => r.name).join(", ")}</p>}
            </div>
          )}
          <DropdownMenuSeparator />
          {erpHref && (
            <DropdownMenuItem asChild>
              <Link href={erpHref}>
                <LayoutGrid size={14} /> Voltar ao ERP
              </Link>
            </DropdownMenuItem>
          )}
          {adminHref && (
            <DropdownMenuItem asChild>
              <Link href={adminHref}>
                <Building2 size={14} /> Administração da Empresa
              </Link>
            </DropdownMenuItem>
          )}
          {platformHref && (
            <DropdownMenuItem asChild>
              <Link href={platformHref}>
                <Landmark size={14} /> Administração Central
              </Link>
            </DropdownMenuItem>
          )}
          {tenant && (
            <DropdownMenuItem asChild>
              <Link href="/app/configuracoes/aparencia">
                <Settings2 size={14} /> Preferências
              </Link>
            </DropdownMenuItem>
          )}
          <div className="flex items-center justify-between gap-2 px-2 py-1.5">
            <span className="text-xs text-muted-foreground">Tema</span>
            <Segmented
              label="Tema"
              size="xs"
              value={preference}
              onChange={setPreference}
              options={[
                { value: "light", label: "Claro" },
                { value: "dark", label: "Escuro" },
                { value: "system", label: "Sistema" },
              ]}
            />
          </div>
          <DropdownMenuItem onSelect={() => setPasswordOpen(true)}>
            <KeyRound size={14} /> Trocar senha
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
            <Info size={14} /> Sobre o ATLAS.ERP
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={logout}>
            <LogOut size={14} /> Sair
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AboutDialog open={aboutOpen} onOpenChange={setAboutOpen} />
      <ChangePasswordDialog open={passwordOpen} onOpenChange={setPasswordOpen} />
      {logoutForm}
    </>
  );
}
