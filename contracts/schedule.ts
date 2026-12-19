// The schedule of reports and inspections: periods, shared hours and vehicles,
// KM progression and totals.
import type { TeamMember } from "./domain.ts";

export type Period = { start: string; end: string };
export type PeriodKind = "outbound" | "work" | "inbound";
export type DayPeriod = Period & {
  id: string;
  kind: PeriodKind;
  pauseMinutes: string;
  odometerStart?: string;
  odometerEnd?: string;
};
export const periodLabels: Record<PeriodKind, string> = {
  outbound: "Deslocamento de ida",
  work: "Trabalho",
  inbound: "Deslocamento de volta",
};
export type DayParticipant = {
  technicianId: string;
  present: boolean;
  odometerStart: string;
  odometerEnd: string;
  periods: DayPeriod[];
  sameHoursAs: string | null;
  sameVehicleAs: string | null;
};
export type Day = {
  id: string;
  date: string;
  odometerStart: string;
  odometerEnd: string;
  hourmeter: string;
  hourmeterLower?: string;
  hourmeterUpper?: string;
  outbound: Period;
  work: Period;
  inbound: Period;
  pause: { period: "outbound" | "work" | "inbound"; minutes: string };
  /** Canonical schedule. Legacy fields remain only for existing/offline records. */
  periods?: DayPeriod[];
  notes?: string;
  /** Undefined only for legacy schedules with a single, unassigned timeline. */
  participants?: DayParticipant[];
};

export function hasNumericReading(value?: string) {
  return value != null && value !== "" && value !== "N/A";
}
export function newDay(id: string): Day {
  return {
    id,
    date: localDate(),
    odometerStart: "",
    odometerEnd: "",
    hourmeter: "",
    hourmeterLower: "",
    hourmeterUpper: "",
    outbound: { start: "", end: "" },
    work: { start: "", end: "" },
    inbound: { start: "", end: "" },
    pause: { period: "work", minutes: "" },
  };
}
export function localDate(date = new Date()) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
const sameDayPeriodMessage =
  "O fim deve ser igual ou posterior ao início, no mesmo dia (até 23:59). Para continuar após meia-noite, adicione outro dia ao cronograma.";
export function periodMinutes(p?: Period) {
  if (!p?.start || !p.end) return 0;
  const parse = (s: string) => {
    if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(s))
      throw new Error("Horário inválido.");
    const [h, m] = s.split(":").map(Number);
    return h * 60 + m;
  };
  const diff = parse(p.end) - parse(p.start);
  if (diff < 0) throw Error(sameDayPeriodMessage);
  return diff;
}
export function dayPeriods(d: Day): DayPeriod[] {
  if (d.periods !== undefined) return d.periods;
  return (["outbound", "work", "inbound"] as const)
    .map((kind) => ({
      id: `${d.id}-${kind}`,
      kind,
      ...d[kind],
      pauseMinutes: d.pause.period === kind ? d.pause.minutes : "",
    }))
    .filter(hasPeriodData);
}
export function hasPeriodData(p: DayPeriod) {
  return Boolean(
    p.start || p.end || p.pauseMinutes || p.odometerStart || p.odometerEnd,
  );
}
export function readingIssue(value?: string) {
  return value &&
    value !== "N/A" &&
    (!/^\d+(?:\.\d{1,3})?$/.test(value) || !Number.isFinite(Number(value)))
    ? "Informe um número não negativo, com até três casas decimais, ou N/A."
    : "";
}
export function periodReadingIssue(period: DayPeriod) {
  return (
    readingIssue(period.odometerStart) ||
    readingIssue(period.odometerEnd) ||
    (hasNumericReading(period.odometerStart) &&
    hasNumericReading(period.odometerEnd) &&
    Number(period.odometerEnd) < Number(period.odometerStart)
      ? "A leitura final de KM deve ser maior ou igual à inicial."
      : "")
  );
}
export function periodKm(period: DayPeriod) {
  const error = periodReadingIssue(period);
  if (error) throw Error(error);
  return hasNumericReading(period.odometerStart) &&
    hasNumericReading(period.odometerEnd)
    ? Number(period.odometerEnd) - Number(period.odometerStart)
    : 0;
}
export function periodNetMinutes(p: DayPeriod) {
  for (const time of [p.start, p.end])
    if (time && !/^([01]\d|2[0-3]):[0-5]\d$/.test(time))
      throw Error("Horário inválido.");
  const duration = periodMinutes(p),
    pause = Number(p.pauseMinutes || 0);
  if (!Number.isFinite(pause) || pause < 0 || pause > duration)
    throw Error("A pausa não pode ultrapassar o período relacionado.");
  return duration - pause;
}
export function orderedPeriods(periods: DayPeriod[]) {
  return (["outbound", "work", "inbound"] as const).flatMap((kind) =>
    periods.filter((p) => p.kind === kind),
  );
}
/** A single calendar day: times never roll over to the next date.
 * N/A doesn't reset KM. Continue after midnight in another schedule day. */
export function periodContinuityIssues(periods: DayPeriod[]): Array<{
  id: string;
  field: "start" | "end" | "odometerStart" | "odometerEnd";
  message: string;
}> {
  const issues: ReturnType<typeof periodContinuityIssues> = [];
  let previousEnd: number | undefined;
  let previousKm: number | undefined;
  const minutes = (v: string) =>
    /^([01]\d|2[0-3]):[0-5]\d$/.test(v)
      ? Number(v.slice(0, 2)) * 60 + Number(v.slice(3))
      : undefined;
  for (const p of orderedPeriods(periods)) {
    for (const field of ["odometerStart", "odometerEnd"] as const) {
      const value = p[field];
      if (!value || value === "N/A" || readingIssue(value)) continue;
      const n = Number(value);
      if (previousKm !== undefined && n < previousKm)
        issues.push({
          id: p.id,
          field,
          message:
            "O KM não pode retroceder em relação à leitura anterior do cronograma.",
        });
      previousKm = Math.max(previousKm ?? n, n);
    }
    const start = minutes(p.start),
      end = minutes(p.end);
    if (start === undefined) continue;
    if (previousEnd !== undefined && start < previousEnd)
      issues.push({
        id: p.id,
        field: "start",
        message:
          "O início deve ser igual ou posterior ao fim do período anterior.",
      });
    if (end === undefined) {
      previousEnd = Math.max(previousEnd ?? start, start);
      continue;
    }
    if (end < start)
      issues.push({
        id: p.id,
        field: "end",
        message: sameDayPeriodMessage,
      });
    previousEnd = Math.max(previousEnd ?? start, start, end);
  }
  return issues;
}
export function formatDuration(minutes: number): string {
  if (!Number.isFinite(minutes) || minutes < 0) return "—";
  const seconds = Math.round(minutes * 60);
  const hours = Math.floor(seconds / 3600),
    remainder = Math.floor((seconds % 3600) / 60),
    extraSeconds = seconds % 60;
  return `${hours}h${String(remainder).padStart(2, "0")}min${extraSeconds ? " " + extraSeconds + "s" : ""}`;
}
export function periodSummary(p: DayPeriod): string {
  try {
    const duration = formatDuration(periodNetMinutes(p));
    const km =
      p.odometerStart === "N/A" || p.odometerEnd === "N/A"
        ? "N/A"
        : p.odometerStart && p.odometerEnd
          ? periodKm(p).toLocaleString("pt-BR", { maximumFractionDigits: 6 })
          : "—";
    return `${duration} líquidos · ${km} km`;
  } catch (error) {
    return (error as Error).message;
  }
}
export function hasDayData(d: Day) {
  if (d.participants !== undefined)
    return Boolean(d.notes?.trim() || d.participants.length);
  return Boolean(
    d.notes?.trim() ||
    d.odometerStart ||
    d.odometerEnd ||
    d.hourmeter ||
    d.hourmeterLower ||
    d.hourmeterUpper ||
    dayPeriods(d).some(hasPeriodData),
  );
}
export function dayTotals(d: Day): {
  work: number;
  travel: number;
  km: number;
} {
  if (d.participants !== undefined) {
    validateDayParticipants(d);
    return d.participants
      .filter((x) => x.present)
      .reduce(
        (total, person) => {
          const t = participantTotals(d, person.technicianId);
          return {
            work: total.work + t.work,
            travel: total.travel + t.travel,
            km: total.km + t.km,
          };
        },
        { work: 0, travel: 0, km: 0 },
      );
  }
  const periods = { outbound: 0, work: 0, inbound: 0 };
  const schedule = dayPeriods(d);
  let km = 0;
  for (const period of schedule) {
    periods[period.kind] += periodNetMinutes(period);
    km += periodKm(period);
  }
  for (const key of [
    "odometerStart",
    "odometerEnd",
    "hourmeter",
    "hourmeterLower",
    "hourmeterUpper",
  ] as const)
    if (
      hasNumericReading(d[key]) &&
      (!Number.isFinite(Number(d[key])) || Number(d[key]) < 0)
    )
      throw new Error("Leituras devem ser números positivos.");
  if (
    hasNumericReading(d.odometerStart) &&
    hasNumericReading(d.odometerEnd) &&
    Number(d.odometerEnd) < Number(d.odometerStart)
  )
    throw new Error("A leitura final de KM deve ser maior ou igual à inicial.");
  return {
    work: periods.work,
    travel: periods.outbound + periods.inbound,
    km: schedule.some((p) => p.odometerStart || p.odometerEnd)
      ? km
      : hasNumericReading(d.odometerStart) && hasNumericReading(d.odometerEnd)
        ? Number(d.odometerEnd) - Number(d.odometerStart)
        : 0,
  };
}
export function validateSchedule(
  days: Day[],
  finalized: boolean,
  requirePeriodKm = false,
) {
  for (const day of days.filter(hasDayData)) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day.date))
      throw Error("Informe a data de cada dia preenchido.");
    dayTotals(day);
    const resolved = day.participants
      ? day.participants
          .filter((p) => p.present)
          .map((p) => participantDay(day, p.technicianId))
      : [day];
    for (const timeline of resolved) {
      const issue = periodContinuityIssues(dayPeriods(timeline))[0];
      if (issue) throw Error(issue.message);
    }
    if (!finalized) continue;
    const present = day.participants?.filter((person) => person.present);
    if (present && !present.length)
      throw Error("Selecione quem trabalhou em cada dia do cronograma.");
    const timelines = present
      ? present.map((p) => ({
          day: participantDay(day, p.technicianId),
          sharedVehicle: !!p.sameVehicleAs,
        }))
      : [{ day, sharedVehicle: false }];
    for (const timeline of timelines) {
      const periods = dayPeriods(timeline.day);
      if (
        (present || requirePeriodKm) &&
        !periods.some((p) => p.start && p.end)
      )
        throw Error(
          "Informe os horários de cada profissional presente no dia.",
        );
      if (
        periods.some(
          (p) =>
            Boolean(p.start) !== Boolean(p.end) ||
            (requirePeriodKm && (!p.start || !p.end)),
        )
      )
        throw Error("Complete início e fim de cada período utilizado.");
      if (
        requirePeriodKm &&
        !timeline.sharedVehicle &&
        periods.some(
          (p) => p.start && p.end && (!p.odometerStart || !p.odometerEnd),
        )
      )
        throw Error(
          "Informe KM inicial e final, ou N/A, em cada período utilizado.",
        );
    }
  }
}
/** Assign legacy hours only to the primary professional, never invent attendance for the rest. */
export function dayParticipants(
  day: Day,
  team: TeamMember[],
): DayParticipant[] {
  if (day.participants !== undefined) return day.participants;
  const primary = team.find((x) => x.technicianId);
  return primary
    ? [
        {
          technicianId: primary.technicianId,
          present: true,
          odometerStart: day.odometerStart,
          odometerEnd: day.odometerEnd,
          periods: dayPeriods(day),
          sameHoursAs: null,
          sameVehicleAs: null,
        },
      ]
    : [];
}
export function participantDay(day: Day, technicianId: string): Day {
  const people = day.participants || [];
  const person = people.find((x) => x.technicianId === technicianId);
  if (!person) throw Error("Profissional não encontrado neste dia.");
  const resolve = (
    id: string,
    field: "sameHoursAs" | "sameVehicleAs",
    seen = new Set<string>(),
  ): DayParticipant => {
    if (seen.has(id))
      throw Error("Referência circular entre profissionais do dia.");
    seen.add(id);
    const p = people.find((x) => x.technicianId === id && x.present);
    if (!p)
      throw Error(
        "O profissional de referência precisa estar presente neste dia.",
      );
    return p[field] ? resolve(p[field]!, field, seen) : p;
  };
  const periodsFor = (
    id: string,
    kind: PeriodKind,
    seen = new Set<string>(),
  ): DayPeriod[] => {
    if (seen.has(id))
      throw Error("Referência circular entre profissionais do dia.");
    seen.add(id);
    const p = people.find((x) => x.technicianId === id && x.present);
    if (!p)
      throw Error(
        "O profissional de referência precisa estar presente neste dia.",
      );
    const reference =
      kind === "work" ? p.sameHoursAs : p.sameVehicleAs || p.sameHoursAs;
    return reference
      ? periodsFor(reference, kind, seen)
      : p.periods.filter((t) => t.kind === kind);
  };
  const vehicle = person.present
    ? resolve(technicianId, "sameVehicleAs")
    : person;
  const periodOrder = [
    ...new Set<PeriodKind>([
      ...dayPeriods(day).map((period) => period.kind),
      ...person.periods.map((period) => period.kind),
      "outbound",
      "work",
      "inbound",
    ]),
  ];
  const periods = person.present
    ? periodOrder.flatMap((kind) =>
        periodsFor(technicianId, kind).map((period, index) => {
          if (!person.sameHoursAs && !person.sameVehicleAs) return period;
          const readings = vehicle.periods.filter((p) => p.kind === kind);
          const ownReading =
            readings.find((p) => p.id === period.id) || readings[index];
          return {
            ...period,
            odometerStart: ownReading?.odometerStart,
            odometerEnd: ownReading?.odometerEnd,
          };
        }),
      )
    : person.periods;
  return {
    ...day,
    participants: undefined,
    notes: "",
    hourmeter: "",
    hourmeterLower: "",
    hourmeterUpper: "",
    periods,
    odometerStart: vehicle.odometerStart,
    odometerEnd: vehicle.odometerEnd,
  };
}
export function participantTotals(day: Day, id: string) {
  const t = dayTotals(participantDay(day, id));
  return {
    ...t,
    km: day.participants?.find((p) => p.technicianId === id)?.sameVehicleAs
      ? 0
      : t.km,
  };
}
export function validateDayParticipants(day: Day) {
  const people = day.participants || [];
  if (new Set(people.map((x) => x.technicianId)).size !== people.length)
    throw Error("Profissional repetido no dia.");
  for (const person of people) {
    // Validate independent values too: toggling a shortcut must never expose corrupt saved data.
    dayTotals({
      ...day,
      participants: undefined,
      notes: "",
      hourmeter: "",
      hourmeterLower: "",
      hourmeterUpper: "",
      periods: person.periods,
      odometerStart: person.odometerStart,
      odometerEnd: person.odometerEnd,
    });
    if (person.present) participantDay(day, person.technicianId);
  }
}
/** Leaving a shortcut restores an existing independent schedule, or starts from the linked one. */
export function separateDayHours(
  day: Day,
  id: string,
): Pick<DayParticipant, "sameHoursAs" | "periods"> {
  const person = day.participants?.find((p) => p.technicianId === id);
  if (!person) throw Error("Profissional não encontrado neste dia.");
  return {
    sameHoursAs: null,
    periods: (person.periods.some(hasPeriodData)
      ? person.periods
      : dayPeriods(participantDay(day, id))
    ).map((p) => ({ ...p })),
  };
}
/** Keep previously entered independent travel, otherwise use the shared trip as an editable starting point. */
export function separateDayVehicle(
  day: Day,
  id: string,
): Pick<
  DayParticipant,
  "sameVehicleAs" | "periods" | "odometerStart" | "odometerEnd"
> {
  const person = day.participants?.find((p) => p.technicianId === id);
  if (!person) throw Error("Profissional não encontrado neste dia.");
  const resolved = participantDay(day, id),
    ownTravel = person.periods.filter((p) => p.kind !== "work"),
    ownWork = person.periods.filter((p) => p.kind === "work"),
    sharedWork = dayPeriods(resolved).filter((p) => p.kind === "work");
  const work = (ownWork.length ? ownWork : sharedWork).map((period, index) => {
    const shared =
      sharedWork.find((p) => p.id === period.id) || sharedWork[index];
    return {
      ...period,
      odometerStart: period.odometerStart || shared?.odometerStart,
      odometerEnd: period.odometerEnd || shared?.odometerEnd,
    };
  });
  return {
    sameVehicleAs: null,
    odometerStart: person.odometerStart || resolved.odometerStart,
    odometerEnd: person.odometerEnd || resolved.odometerEnd,
    periods: [
      ...work,
      ...(ownTravel.some(hasPeriodData)
        ? ownTravel
        : dayPeriods(resolved).filter((p) => p.kind !== "work")
      ).map((p) => ({ ...p })),
    ],
  };
}
/** Preserve dependent schedules if the reference leaves; no dangling links or lost hours. */
export function setDayPresence(
  day: Day,
  technicianId: string,
  present: boolean,
): DayParticipant[] {
  const people = day.participants || [];
  if (!people.some((x) => x.technicianId === technicianId))
    return [
      ...people,
      {
        technicianId,
        present,
        periods: [],
        odometerStart: "",
        odometerEnd: "",
        sameHoursAs: null,
        sameVehicleAs: null,
      },
    ];
  return people.map((person) => {
    if (person.technicianId === technicianId)
      return {
        ...person,
        present,
        ...(!present && person.present && person.sameHoursAs
          ? separateDayHours(day, person.technicianId)
          : {}),
        ...(!present ? { sameHoursAs: null, sameVehicleAs: null } : {}),
      };
    if (present) return person;
    const detachedVehicle =
      person.sameVehicleAs === technicianId
        ? separateDayVehicle(day, person.technicianId)
        : {};
    return {
      ...person,
      ...detachedVehicle,
      ...(person.sameHoursAs === technicianId
        ? {
            sameHoursAs: null,
            periods: participantDay(day, person.technicianId).periods!.map(
              (p) => ({ ...p }),
            ),
          }
        : {}),
    };
  });
}
