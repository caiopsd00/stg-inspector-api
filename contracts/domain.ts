import {
  dayPeriods,
  hasNumericReading,
  hasPeriodData,
  participantDay,
  setDayPresence,
  validateSchedule,
  type Day,
} from "./schedule.ts";

export * from "./schedule.ts";

export type Kind = "reports" | "inspections";
export const catalogKinds = [
  "clients",
  "technicians",
  "equipment",
  "parts",
  "vehicles",
  "rentalCompanies",
] as const;
export type CatalogKind = (typeof catalogKinds)[number];
export const userRoles = ["admin", "technician", "technician_admin"] as const;
export type UserRole = (typeof userRoles)[number];
export const canAdminister = (role?: string) =>
  role === "admin" || role === "technician_admin";
export const isTechnician = (role?: string) =>
  role === "technician" || role === "technician_admin";
export const userRoleLabels: Record<UserRole, string> = {
  admin: "Administrador",
  technician: "Técnico",
  technician_admin: "Técnico + ADM",
};
export type YesNo = "" | "Sim" | "Não";
export type SignerRole = "technician" | "client";
export type SignatureTarget = {
  kind: Kind;
  recordId: string;
  signerRole: SignerRole;
  signerName: string;
};
export type Media = {
  id?: string;
  uri: string;
  name: string;
  width?: number;
  height?: number;
  createdAt?: string;
  captureId?: string;
  signerName?: string;
};
// Finalized service report as shown beside the equipment choice. Reports carry
// free-text pending items per reason; blank ones are not listed.
export type EquipmentReport = {
  id: string;
  number: string;
  date: string;
  pendings: { reason: string; text: string }[];
};
export type Catalog = {
  id: string;
  kind: CatalogKind;
  name: string;
  identifier: string | null;
  clientId: string | null;
  data: Record<string, any>;
  active: boolean;
  version: number;
  permissions?: { edit: boolean; archive: boolean };
  // Equipment only, newest first. Absent when the server has not informed it.
  lastReports?: EquipmentReport[];
};
// The form being filled may itself be the newest report of the equipment.
export const previousEquipmentReport = (
  equipment: Pick<Catalog, "lastReports"> | undefined,
  currentReportId: string,
) => equipment?.lastReports?.find((report) => report.id !== currentReportId);
export type Service = {
  id: string;
  description: string;
  notes: string;
  photos: Media[];
  completed?: YesNo;
};
export type Reason = {
  id: string;
  description: string;
  services: Service[];
  pending: string;
};
export type Part = {
  id: string;
  catalogId?: string;
  code: string;
  description: string;
  supplier: string;
  quantity: number;
  kind: "requested" | "replaced";
  codeHistory: string[];
};
export type TeamMember = {
  technicianId: string;
  role: "technician" | "auxiliary";
  charged?: YesNo;
};
export type Report = {
  formRevision?: 2;
  primaryTechnicianCharged?: YesNo;
  primaryTechnicianRole?: TeamMember["role"];
  type: string;
  operator: string;
  requester: string;
  location: string;
  auxiliaries: string[];
  // Optional for reports created before per-person roles were introduced.
  additionalTechnicians?: TeamMember[];
  equipment: Record<string, string>;
  reasons: Reason[];
  parts: Part[];
  days: Day[];
  concluded: string;
  released: string;
  photosSent: string;
  observations: string;
  technicianSignature?: Media;
  clientSignature?: Media;
};
export type Entry<TPayload = any> = {
  id: string;
  kind: Kind;
  number: string;
  clientId: string | null;
  technicianId: string | null;
  equipmentId: string | null;
  vehicleId?: string | null;
  clientName?: string;
  technicianName?: string;
  date: string;
  status: "draft" | "finalized";
  payload: TPayload;
  version: number;
  createdAt: string;
  updatedAt: string;
};
export function documentFilename(
  client: string | null | undefined,
  number: string,
  format: "pdf" | "docx",
) {
  const safe = (value: string, fallback: string) =>
    value
      .normalize("NFC")
      .replace(/[<>:"/\\|?*\u0000-\u001f\u007f]/g, "-")
      .replace(/\s+/g, "-")
      .replace(/-+/g, "-")
      .replace(/^[.\-]+|[.\-]+$/g, "")
      .slice(0, 90) || fallback;
  return `${safe(client || "", "CLIENTE")}-${safe(number, "OS")}.${format}`;
}

export function signatureDateTime(value?: string) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", {
    timeZone: "America/Sao_Paulo",
    dateStyle: "short",
    timeStyle: "short",
  }).format(date);
}
export const equipmentFields = [
  ["type", "Tipo"],
  ["brand", "Marca"],
  ["model", "Modelo"],
  ["serial", "Série/chassi"],
  ["nominalCapacity", "Capacidade nominal"],
  ["year", "Ano de fabricação"],
  ["plate", "Placa"],
  ["fleet", "Frota"],
] as const;
export const equipmentTypes = ["Guindaste", "Caminhão Munck", "PTA", "Outro"];
// Editing the selected client must not discard the equipment or its readings.
export function changeEntryClient<T extends Entry>(
  entry: T,
  clientId: string | null,
): T {
  if (clientId === entry.clientId) return entry;
  const documentFields = { ...entry.payload.documentFields };
  for (const key of [
    "001",
    "002",
    "003",
    "004",
    "005",
    "006",
    "007",
    "008",
    "hourmeterUpper",
    "equipmentBrand",
    "equipmentPlate",
    "equipmentFleet",
  ])
    documentFields[key] = "";
  return {
    ...entry,
    clientId,
    equipmentId: null,
    payload:
      entry.kind === "reports"
        ? { ...entry.payload, equipment: {} }
        : { ...entry.payload, documentFields },
  };
}
export function permanentEquipment(
  data: Record<string, unknown> = {},
): Record<string, string> {
  return Object.fromEntries(
    equipmentFields.map(([key]) => [
      key,
      typeof data[key] === "string" ? data[key] : "",
    ]),
  );
}
export function validateEquipment(data: Record<string, string>) {
  for (const [key, label] of equipmentFields.slice(0, 4))
    if (!data[key]?.trim())
      throw Error(`Informe ${label.toLowerCase()} do equipamento.`);
}
export function equipmentLabel(
  data: Record<string, unknown> = {},
  fallback = "",
) {
  return (
    [data.model, data.serial]
      .filter(
        (value): value is string => typeof value === "string" && !!value.trim(),
      )
      .map((value) => value.trim())
      .join(" - ") || fallback
  );
}
export const reportTypeLabels: Record<string, string> = {
  externo: "Externo",
  interno: "Interno (Galpão BR LIFT)",
  remoto: "Remoto",
};
export const isNonTravelReport = (type: string) =>
  type === "interno" || type === "remoto";
export function hasReportTravel(p: Report) {
  return p.days.some((d) =>
    d.participants !== undefined
      ? d.participants
          .filter((x) => x.present)
          .some((x) => {
            const resolved = participantDay(d, x.technicianId);
            return Boolean(
              resolved.odometerStart ||
              resolved.odometerEnd ||
              dayPeriods(resolved).some(
                (p) => p.kind !== "work" && hasPeriodData(p),
              ),
            );
          })
      : Boolean(
          d.odometerStart ||
          d.odometerEnd ||
          dayPeriods(d).some(
            (period) => period.kind !== "work" && hasPeriodData(period),
          ),
        ),
  );
}
export function changeReportType(p: Report, type: string): Report {
  if (!isNonTravelReport(type)) return { ...p, type };
  return {
    ...p,
    type,
    location: type === "remoto" ? "Remoto" : "Galpão BR LIFT",
    days: p.days.map((d) => ({
      ...d,
      odometerStart: "",
      odometerEnd: "",
      outbound: { start: "", end: "" },
      inbound: { start: "", end: "" },
      periods: dayPeriods(d).filter((period) => period.kind === "work"),
      participants: d.participants?.map((x) => ({
        ...x,
        odometerStart: "",
        odometerEnd: "",
        sameVehicleAs: null,
        periods: x.periods.filter((p) => p.kind === "work"),
      })),
      pause: {
        period: "work",
        minutes: d.pause.period === "work" ? d.pause.minutes : "",
      },
    })),
  };
}
export function reportTeam(
  entry: Pick<Entry, "technicianId" | "payload">,
): TeamMember[] {
  const p = entry.payload as Report;
  const additional =
    p.additionalTechnicians ??
    [...new Set(p.auxiliaries || [])]
      .filter((id) => id !== entry.technicianId)
      .map((technicianId) => ({ technicianId, role: "auxiliary" as const }));
  return [
    {
      technicianId: entry.technicianId || "",
      role: p.primaryTechnicianRole || "technician",
      ...(p.primaryTechnicianCharged !== undefined
        ? { charged: p.primaryTechnicianCharged }
        : {}),
    },
    ...additional,
  ];
}
export function withReportTeam<
  T extends Pick<Entry, "technicianId" | "payload">,
>(entry: T, team: TeamMember[]): T {
  const additionalTechnicians = team.slice(1).map((member) => ({ ...member }));
  return {
    ...entry,
    technicianId: team[0]?.technicianId || null,
    payload: {
      ...entry.payload,
      primaryTechnicianCharged: team[0]?.charged,
      primaryTechnicianRole: team[0]?.role || "technician",
      days: (entry.payload.days || []).map((day: Day) => {
        if (day.participants === undefined) return day;
        let current = day;
        for (const person of day.participants)
          if (!team.some((m) => m.technicianId === person.technicianId))
            current = {
              ...current,
              participants: setDayPresence(current, person.technicianId, false),
            };
        return {
          ...current,
          participants: current.participants!.filter((p) =>
            team.some((m) => m.technicianId === p.technicianId),
          ),
        };
      }),
      additionalTechnicians,
      auxiliaries: additionalTechnicians
        .filter((m) => m.role === "auxiliary")
        .map((m) => m.technicianId),
    },
  };
}
export function validateReportTeam(
  entry: Pick<Entry, "technicianId" | "payload">,
) {
  const team = reportTeam(entry);
  if (team.length > 1 && team.some((m) => !m.technicianId))
    throw Error(
      "Selecione todos os profissionais da equipe ou remova as linhas vazias.",
    );
  const ids = team.map((m) => m.technicianId).filter(Boolean);
  if (new Set(ids).size !== ids.length)
    throw Error("Um profissional não pode aparecer mais de uma vez na equipe.");
  for (const day of (entry.payload as Report).days)
    for (const person of day.participants || [])
      if (!ids.includes(person.technicianId))
        throw Error(
          "Há profissional no cronograma que não pertence mais à equipe. Revise a participação nesse dia.",
        );
}
export function newReport(): Report {
  return {
    type: "externo",
    operator: "",
    requester: "",
    location: "",
    auxiliaries: [],
    equipment: {},
    reasons: [],
    parts: [],
    days: [],
    concluded: "",
    released: "",
    photosSent: "",
    observations: "",
  };
}
export function singleService(reason: Reason): Service {
  const [first, ...rest] = reason.services;
  if (!first)
    return {
      id: reason.id + "-service",
      description: "",
      notes: "",
      photos: [],
      completed: "",
    };
  if (!rest.length) return first;
  return {
    ...first,
    description: reason.services
      .map((s) => s.description)
      .filter(Boolean)
      .join("\n\n"),
    notes: reason.services
      .map((s) => s.notes)
      .filter(Boolean)
      .join("\n\n"),
    photos: reason.services.flatMap((s) => s.photos),
    completed: "",
  };
}
export function validateReport(p: Report, finalized: boolean) {
  for (const key of [
    "odometer",
    "hourmeter",
    "hourmeterLower",
    "hourmeterUpper",
  ]) {
    const value = p.equipment?.[key];
    if (
      hasNumericReading(value) &&
      (!Number.isFinite(Number(value)) || Number(value) < 0)
    )
      throw Error("KM e horímetros devem ser números positivos ou N/A.");
  }
  if (
    !Array.isArray(p.reasons) ||
    !Array.isArray(p.parts) ||
    !Array.isArray(p.days)
  )
    throw new Error("Estrutura do atendimento inválida.");
  validateSchedule(p.days, finalized, p.formRevision === 2);
  if (p.formRevision === 2 && p.reasons.some((r) => r.services.length !== 1))
    throw Error("Cada motivo deve ter um único serviço.");
  for (const part of p.parts)
    if (
      !part.code.trim() ||
      !Number.isFinite(Number(part.quantity)) ||
      Number(part.quantity) <= 0 ||
      !["requested", "replaced"].includes(part.kind)
    )
      throw new Error(
        "Peças precisam de código, quantidade positiva e tipo de aplicação.",
      );
  if (finalized) {
    if (isNonTravelReport(p.type) && hasReportTravel(p))
      throw Error(
        "Atendimento interno ou remoto não utiliza KM de deslocamento nem períodos de ida/volta. Revise o cronograma.",
      );
    validateEquipment(p.equipment);
    if (!p.reasons.length || p.reasons.some((r) => !r.description.trim()))
      throw new Error("Informe os motivos do serviço.");
    if (
      p.reasons.some(
        (r) =>
          !r.services.length || r.services.some((s) => !s.description.trim()),
      )
    )
      throw new Error(
        "Descreva pelo menos um serviço em cada motivo; remova serviços vazios.",
      );
    if (p.formRevision === 2) {
      if (
        p.reasons.some(
          (r) => r.services.length !== 1 || !r.services[0].completed,
        )
      )
        throw Error(
          "Informe um único serviço e se ele foi concluído em cada motivo.",
        );
      if (
        !p.primaryTechnicianCharged ||
        p.additionalTechnicians?.some((member) => !member.charged)
      )
        throw Error("Informe se o serviço de cada profissional foi cobrado.");
    }
    if (!p.concluded || !p.released)
      throw new Error("Preencha o status final.");
    if (!p.technicianSignature?.uri || !p.clientSignature?.uri)
      throw new Error(
        "Assinaturas do técnico e cliente são obrigatórias para finalizar.",
      );
  }
}
export function digits(value: string) {
  return value.replace(/\D/g, "");
}
export function canonicalDocument(kind: CatalogKind, value: string) {
  const v =
    kind === "clients" || kind === "vehicles"
      ? value.toUpperCase().replace(/[^A-Z0-9]/g, "")
      : kind === "technicians"
        ? digits(value)
        : value.trim().toUpperCase();
  if (kind === "clients" && !/^[A-Z0-9]{12}[0-9]{2}$/.test(v))
    throw new Error(
      "CNPJ precisa ter 14 caracteres, com os dois últimos numéricos.",
    );
  if (kind === "technicians" && v.length !== 11)
    throw new Error("CPF precisa ter 11 dígitos.");
  if (kind === "parts" && !v) throw new Error("Informe o código da peça.");
  if (kind === "vehicles" && (!v || v.length > 20))
    throw new Error("Informe a placa do veículo.");
  return v;
}
