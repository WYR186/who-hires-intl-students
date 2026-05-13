import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readSheet } from "read-excel-file/node";

type Degree = "undergrad" | "grad";
type Authorization = "cpt" | "opt";

type InputSheet = {
  degree: Degree;
  authorization: Authorization;
  fileName: string;
  sheetName: string;
};

type AggregateRecord = {
  major: string;
  employer: string;
  degree: Degree;
  authorization: Authorization;
  count: number;
};

type CounterMap = Record<string, number>;

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SOURCE_DIR = path.join(ROOT, "data", "source");
const OUTPUT_PATH = path.join(ROOT, "public", "data.json");

const INPUT_SHEETS: InputSheet[] = [
  {
    degree: "undergrad",
    authorization: "cpt",
    fileName: "Undergrad_CPT_OPT_Spring2026.xlsx",
    sheetName: "CPT by Major - UG",
  },
  {
    degree: "undergrad",
    authorization: "opt",
    fileName: "Undergrad_CPT_OPT_Spring2026.xlsx",
    sheetName: "OPT by Major - after UG",
  },
  {
    degree: "grad",
    authorization: "cpt",
    fileName: "Graduate_CPT_OPT_Spring2026.xlsx",
    sheetName: "CPT by Major - Grad",
  },
  {
    degree: "grad",
    authorization: "opt",
    fileName: "Graduate_CPT_OPT_Spring2026.xlsx",
    sheetName: "OPT by Major - after Grad",
  },
];

const BRAND_CASING = new Map<string, string>([
  ["amd", "AMD"],
  ["aws", "AWS"],
  ["bytedance", "ByteDance"],
  ["country financial", "COUNTRY Financial"],
  ["earthsense", "EarthSense"],
  ["ibm", "IBM"],
  ["kpmg", "KPMG"],
  ["mathworks", "MathWorks"],
  ["nvidia", "NVIDIA"],
  ["pwc", "PwC"],
  ["tiktok", "TikTok"],
]);

const EMPLOYER_ALIASES = new Map<string, string>(
  [
    ["Amazon.com Services LLC", "Amazon"],
    ["Amazon.com Services, LLC", "Amazon"],
    ["Apple Inc", "Apple"],
    ["Apple Inc.", "Apple"],
    ["Google LLC", "Google"],
    ["Meta Platform", "Meta Platforms"],
    ["Meta Platforms Inc", "Meta Platforms"],
    ["Meta Platforms Inc.", "Meta Platforms"],
    ["Microsoft Corporation", "Microsoft"],
    ["Nvidia Corporation", "NVIDIA"],
    ["NVIDIA Corporation", "NVIDIA"],
    ["Tesla Inc", "Tesla"],
    ["Tesla, Inc", "Tesla"],
    ["Tesla, Inc.", "Tesla"],
    ["Tesla Motors", "Tesla"],
    ["Tesla Motors Inc", "Tesla"],
    ["Tesla Motors, Inc.", "Tesla"],
  ].map(([variant, canonical]) => [aliasKey(variant), canonical]),
);

function cleanText(value: unknown): string {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function aliasKey(value: unknown): string {
  return cleanText(value)
    .replace(/[.,]/g, "")
    .replace(/\s*&\s*/g, " and ")
    .toLowerCase();
}

function titleCaseAllCaps(value: string): string {
  const keepSmall = new Set(["and", "of", "the", "for", "in", "on", "at", "to"]);

  return value
    .toLowerCase()
    .split(" ")
    .map((word, index) => {
      if (index > 0 && keepSmall.has(word)) {
        return word;
      }

      return word
        .split("-")
        .map((part) => (part ? `${part[0].toUpperCase()}${part.slice(1)}` : part))
        .join("-");
    })
    .join(" ");
}

function smartCasing(value: string): string {
  const key = aliasKey(value);
  const brand = BRAND_CASING.get(key);

  if (brand) {
    return brand;
  }

  const letters = value.replace(/[^A-Za-z]/g, "");
  const isAllCaps = letters.length > 3 && letters === letters.toUpperCase();

  if (isAllCaps) {
    return titleCaseAllCaps(value);
  }

  return value;
}

function canonicalEmployer(rawValue: unknown): string {
  const cleaned = cleanText(rawValue);
  const alias = EMPLOYER_ALIASES.get(aliasKey(cleaned));

  if (alias) {
    return alias;
  }

  return smartCasing(cleaned);
}

function canonicalMajor(rawValue: unknown): string {
  return smartCasing(cleanText(rawValue));
}

function sourceLabel(rawValue: unknown, canonical: string): string {
  const raw = String(rawValue ?? "").normalize("NFKC").replace(/\u00a0/g, " ");
  const trimmed = cleanText(raw);
  const display = smartCasing(trimmed);

  if (trimmed !== raw) {
    return `${display} (extra spacing in source)`;
  }

  if (display !== canonical) {
    return display;
  }

  return trimmed;
}

function increment(counter: CounterMap, key: string, count = 1): void {
  counter[key] = (counter[key] ?? 0) + count;
}

function sortedAliasMap(source: Map<string, Set<string>>): Record<string, string[]> {
  return Object.fromEntries(
    [...source.entries()]
      .map(([name, aliases]) => [
        name,
        [...aliases]
          .filter((alias) => alias && alias !== name)
          .sort((a, b) => a.localeCompare(b)),
      ] as const)
      .filter(([, aliases]) => aliases.length > 0)
      .sort(([a], [b]) => a.localeCompare(b)),
  );
}

function compactAliasMap(
  source: Record<string, string[]>,
  indexByName: Map<string, number>,
): Array<[number, string[]]> {
  return Object.entries(source)
    .map(([name, aliases]) => [indexByName.get(name), aliases] as const)
    .filter((entry): entry is readonly [number, string[]] => entry[0] !== undefined)
    .map(([index, aliases]) => [index, aliases]);
}

const recordMap = new Map<string, AggregateRecord>();
const employerAliases = new Map<string, Set<string>>();
const majorAliases = new Map<string, Set<string>>();
const totalsByDegree: CounterMap = { undergrad: 0, grad: 0 };
const totalsByAuthorization: CounterMap = { cpt: 0, opt: 0 };
const sourceRows: Array<InputSheet & { rows: number }> = [];

for (const input of INPUT_SHEETS) {
  const filePath = path.join(SOURCE_DIR, input.fileName);
  const rows = await readSheet(filePath, input.sheetName);

  if (rows.length === 0) {
    throw new Error(`Empty sheet "${input.sheetName}" in ${input.fileName}`);
  }

  const [header, ...body] = rows;
  const majorIndex = header.findIndex((cell) => cleanText(cell) === "Primary_Major");
  const employerIndex = header.findIndex((cell) => cleanText(cell) === "Employer_Name");

  if (majorIndex === -1 || employerIndex === -1) {
    throw new Error(`Missing expected columns in "${input.sheetName}" of ${input.fileName}`);
  }

  let validRows = 0;

  for (const row of body) {
    const rawMajor = row[majorIndex];
    const rawEmployer = row[employerIndex];
    const major = canonicalMajor(rawMajor);
    const employer = canonicalEmployer(rawEmployer);

    if (!major || !employer) {
      continue;
    }

    validRows += 1;
    increment(totalsByDegree, input.degree);
    increment(totalsByAuthorization, input.authorization);

    const key = [
      input.degree,
      input.authorization,
      aliasKey(major),
      aliasKey(employer),
    ].join("|");

    const current =
      recordMap.get(key) ??
      ({
        major,
        employer,
        degree: input.degree,
        authorization: input.authorization,
        count: 0,
      } satisfies AggregateRecord);

    current.count += 1;
    recordMap.set(key, current);

    if (!employerAliases.has(employer)) {
      employerAliases.set(employer, new Set());
    }

    employerAliases.get(employer)?.add(sourceLabel(rawEmployer, employer));

    if (!majorAliases.has(major)) {
      majorAliases.set(major, new Set());
    }

    majorAliases.get(major)?.add(sourceLabel(rawMajor, major));
  }

  sourceRows.push({ ...input, rows: validRows });
}

const records = [...recordMap.values()].sort((a, b) => {
  return (
    a.major.localeCompare(b.major) ||
    a.employer.localeCompare(b.employer) ||
    a.degree.localeCompare(b.degree) ||
    a.authorization.localeCompare(b.authorization)
  );
});

const majors = new Set(records.map((record) => record.major));
const employers = new Set(records.map((record) => record.employer));
const hireRecords = records.reduce((sum, record) => sum + record.count, 0);
const majorNames = [...majors].sort((a, b) => a.localeCompare(b));
const employerNames = [...employers].sort((a, b) => a.localeCompare(b));
const majorIndex = new Map(majorNames.map((name, index) => [name, index]));
const employerIndex = new Map(employerNames.map((name, index) => [name, index]));
const employerAliasGroups = sortedAliasMap(employerAliases);
const majorAliasGroups = sortedAliasMap(majorAliases);

const payload = {
  schemaVersion: 2,
  meta: {
    generatedAt: new Date().toISOString(),
    source: {
      title: "Companies that hired Illini with CPT/OPT status",
      url: "https://www.careercenter.illinois.edu/international-students/companies",
      officialLastUpdated: "February 2026",
      note: "This project is independent and not an official UIUC product.",
    },
    totals: {
      hireRecords,
      aggregatedRecords: records.length,
      majors: majors.size,
      employers: employers.size,
      byDegree: totalsByDegree,
      byAuthorization: totalsByAuthorization,
    },
    sourceRows,
    cleaning: {
      employerAliasGroups: compactAliasMap(employerAliasGroups, employerIndex),
      majorAliasGroups: compactAliasMap(majorAliasGroups, majorIndex),
      rules: [
        "Trimmed extra spacing.",
        "Collapsed repeated whitespace.",
        "Normalized common brand casing.",
        "Merged a small set of exact known employer aliases.",
      ],
    },
  },
  majors: majorNames,
  employers: employerNames,
  records: records.map((record) => {
    const type =
      (record.degree === "grad" ? 2 : 0) + (record.authorization === "opt" ? 1 : 0);
    const parts = [
      majorIndex.get(record.major)!.toString(36),
      employerIndex.get(record.employer)!.toString(36),
      type.toString(36),
    ];

    if (record.count !== 1) {
      parts.push(record.count.toString(36));
    }

    return parts.join(".");
  }),
};

mkdirSync(path.dirname(OUTPUT_PATH), { recursive: true });
writeFileSync(`${OUTPUT_PATH}`, `${JSON.stringify(payload)}\n`);

console.log(
  `Wrote ${path.relative(ROOT, OUTPUT_PATH)} with ${hireRecords} source rows, ${records.length} aggregate rows, ${majors.size} majors, and ${employers.size} employers.`,
);
