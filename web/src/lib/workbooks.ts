import * as XLSX from "@e965/xlsx/dist/xlsx.mini.min.js";

export interface RosterImportStudent {
  institutional_id: string;
  name?: string;
}

export interface RosterColumnCandidate {
  key: string;
  idColumn: number;
  nameColumn: number;
  idLabel: string;
  nameLabel: string;
  matches: number;
  exampleId: string;
  exampleText: string;
  likelySerial: boolean;
}

export interface GradebookStudent {
  id: string;
  institutional_id: string;
  name: string;
  roster_name: string | null;
}

export interface GradebookLecture {
  id: string;
  title: string;
  scheduled_start: number;
  status: string;
}

export interface GradebookData {
  course: { id: string; code: string; name: string };
  students: GradebookStudent[];
  lectures: GradebookLecture[];
  attendance: { student_id: string; lecture_id: string }[];
}

export interface GradebookImportEntry {
  student_id: string;
  lecture_id: string;
  attendance?: "present" | "absent";
}

export interface ParsedGradebookEntry {
  institutional_id: string;
  lecture_id: string;
  attendance?: "present" | "absent";
}

export interface ParsedGradebook {
  courseId: string;
  entries: ParsedGradebookEntry[];
}

export function courseAttendanceScore(data: GradebookData, studentId: string): string {
  const attended = new Set(
    data.attendance
      .filter((entry) => entry.student_id === studentId)
      .map((entry) => entry.lecture_id),
  );
  const attendedCount = data.lectures.filter((lecture) => attended.has(lecture.id)).length;
  return `${attendedCount}/${data.lectures.length}`;
}

const ID_PATTERN = /^[A-Za-z0-9._-]{1,40}$/;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const MAX_ROSTER_ROWS = 200;
const MAX_GRADEBOOK_ROWS = 25_000;

function cellText(value: unknown): string {
  if (value === null || value === undefined) return "";
  if (typeof value === "string" || typeof value === "number" || typeof value === "boolean") return String(value).trim();
  return "";
}

function isRosterText(value: unknown): boolean {
  const text = cellText(value);
  return /\p{L}/u.test(text) && !/^\d+$/.test(text);
}

function rowsFromSheet(sheet: XLSX.WorkSheet): unknown[][] {
  return XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: "", blankrows: false });
}

function readWorkbook(buffer: ArrayBuffer): XLSX.WorkBook {
  try {
    return XLSX.read(buffer, { type: "array", cellDates: false });
  } catch {
    throw new Error("The file is not a readable Excel workbook (.xlsx).");
  }
}

function firstSheet(workbook: XLSX.WorkBook): XLSX.WorkSheet {
  const name = workbook.SheetNames[0];
  if (!name || !workbook.Sheets[name]) throw new Error("The workbook has no worksheets.");
  return workbook.Sheets[name];
}

function headerKey(value: unknown): string {
  return cellText(value).toLocaleLowerCase().replace(/[\s_\-()[\].:]+/g, "");
}

const ID_HEADERS = new Set(["id", "studentid", "studentnumber", "universityid", "studentno", "رقمالطالب", "الرقمالجامعي"]);
const NAME_HEADERS = new Set(["name", "studentname", "fullname", "اسم", "اسمالطالب", "الاسم"]);

function columnLabel(index: number): string {
  let value = index + 1;
  let label = "";
  while (value > 0) {
    value--;
    label = String.fromCharCode(65 + value % 26) + label;
    value = Math.floor(value / 26);
  }
  return label;
}

function rosterWorkbookParts(buffer: ArrayBuffer) {
  const rows = rowsFromSheet(firstSheet(readWorkbook(buffer)));
  const header = rows[0] ?? [];
  const idHeader = header.findIndex((value) => ID_HEADERS.has(headerKey(value)));
  const nameHeader = header.findIndex((value) => NAME_HEADERS.has(headerKey(value)));
  const hasHeader = idHeader >= 0 || nameHeader >= 0;
  const dataRows = hasHeader ? rows.slice(1) : rows;
  const isIdLike = (value: unknown) => {
    const text = cellText(value);
    return ID_PATTERN.test(text) && /\d/.test(text);
  };
  const idColumns = new Set<number>();
  const textColumns = new Set<number>();
  for (const row of dataRows) {
    for (let column = 0; column < row.length; column++) {
      if (isIdLike(row[column])) idColumns.add(column);
      if (isRosterText(row[column])) textColumns.add(column);
    }
  }
  const pairs = new Set<string>();
  for (const idColumn of idColumns) {
    for (const nameColumn of textColumns) {
      if (idColumn !== nameColumn) pairs.add(`${idColumn}:${nameColumn}`);
    }
  }
  if (idHeader >= 0 && nameHeader >= 0) pairs.add(`${idHeader}:${nameHeader}`);
  const headerLabel = (index: number) =>
    (hasHeader && cellText(header[index])) || `Column ${columnLabel(index)}`;
  const candidates: (RosterColumnCandidate & { headerMatches: number; averageIdLength: number })[] = [];

  for (const pair of pairs) {
    const columns = pair.split(":").map(Number);
    const idColumn = columns[0]!;
    const nameColumn = columns[1]!;
    const matchedRows = dataRows.filter((row) => isIdLike(row[idColumn]) && isRosterText(row[nameColumn]));
    if (!matchedRows.length) continue;
    const idValues = matchedRows.map((row) => cellText(row[idColumn]));
    const numericValues = idValues.filter((value) => /^\d+$/.test(value)).map(Number);
    const sortedNumbers = [...numericValues].sort((a, b) => a - b);
    const sequential = sortedNumbers.length === idValues.length
      && sortedNumbers.every((value, index) => value <= 999 && value === sortedNumbers[0]! + index);
    const maxNumericId = numericValues.length ? Math.max(...numericValues) : 0;
    const likelySerial = sequential
      && matchedRows.length > 1
      && maxNumericId <= matchedRows.length + 1
      && [...pairs].some((other) => {
        const otherColumns = other.split(":").map(Number);
        const otherId = otherColumns[0]!;
        const otherName = otherColumns[1]!;
        if (otherId === idColumn) return false;
        const otherIds = dataRows.filter((row) => isIdLike(row[otherId]) && isRosterText(row[otherName]))
          .map((row) => cellText(row[otherId]));
        return otherIds.length >= matchedRows.length && otherIds.some((value) => value.length > 3);
      });
    candidates.push({
      key: pair,
      idColumn,
      nameColumn,
      idLabel: headerLabel(idColumn),
      nameLabel: headerLabel(nameColumn),
      matches: matchedRows.length,
      exampleId: idValues[0]!,
      exampleText: cellText(matchedRows[0]![nameColumn]),
      likelySerial,
      averageIdLength: idValues.reduce((total, value) => total + value.length, 0) / idValues.length,
      headerMatches: Number(idColumn === idHeader) + Number(nameColumn === nameHeader),
    });
  }
  const bestMatchesById = new Map<number, number>();
  for (const candidate of candidates) {
    bestMatchesById.set(candidate.idColumn, Math.max(
      bestMatchesById.get(candidate.idColumn) ?? 0,
      candidate.matches,
    ));
  }
  const plausibleCandidates = candidates.filter((candidate) =>
    candidate.matches >= (bestMatchesById.get(candidate.idColumn) ?? 0) - 2
    || candidate.headerMatches > 0,
  );
  plausibleCandidates.sort((a, b) =>
    b.matches - a.matches
    || Number(a.likelySerial) - Number(b.likelySerial)
    || b.averageIdLength - a.averageIdLength
    || b.headerMatches - a.headerMatches
    || a.idColumn - b.idColumn
    || a.nameColumn - b.nameColumn,
  );
  return { dataRows, candidates: plausibleCandidates };
}

export function detectRosterColumns(buffer: ArrayBuffer): RosterColumnCandidate[] {
  return rosterWorkbookParts(buffer).candidates;
}

export function parseRosterWorkbook(buffer: ArrayBuffer, candidateKey?: string): RosterImportStudent[] {
  const { dataRows, candidates } = rosterWorkbookParts(buffer);
  const selected = candidateKey
    ? candidates.find((candidate) => candidate.key === candidateKey)
    : candidates[0];
  if (!selected) return [];

  const students: RosterImportStudent[] = [];
  for (const row of dataRows) {
    const institutionalId = cellText(row[selected.idColumn]);
    if (!institutionalId || !ID_PATTERN.test(institutionalId)) continue;
    const rawName = cellText(row[selected.nameColumn]);
    const name = isRosterText(rawName) ? rawName.replace(/\s+/g, " ") : "";
    students.push({ institutional_id: institutionalId, ...(name ? { name } : {}) });
    if (students.length > MAX_ROSTER_ROWS) throw new Error(`A roster import can include up to ${MAX_ROSTER_ROWS} students at a time.`);
  }
  return students;
}

export function createRosterTemplate(): XLSX.WorkBook {
  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet([
    ["Student ID", "Student name (optional)"],
  ]);
  XLSX.utils.book_append_sheet(workbook, sheet, "Students");
  return workbook;
}

export function downloadRosterTemplate(): void {
  XLSX.writeFile(createRosterTemplate(), "student-roster-template.xlsx", { bookType: "xlsx" });
}

export function createGradebookWorkbook(data: GradebookData, onlyStudentId?: string): XLSX.WorkBook {
  const students = onlyStudentId
    ? data.students.filter((student) => student.id === onlyStudentId)
    : data.students;
  if (onlyStudentId && !students.length) throw new Error("Student is not in this course roster.");

  const attendance = new Set(data.attendance.map((entry) => `${entry.student_id}:${entry.lecture_id}`));
  const headers: unknown[] = ["Student ID", "Student name"];
  const metadata: unknown[] = [`course:${data.course.id}`, "student_id"];
  for (const [index, lecture] of data.lectures.entries()) {
    const label = `L${index + 1}`;
    headers.push(`${label} Attendance`);
    metadata.push(`attendance:${lecture.id}`);
  }
  headers.push("Final score");
  metadata.push("final_score");
  const rows: unknown[][] = [headers, metadata];
  for (const student of students) {
    const row: unknown[] = [student.institutional_id, student.roster_name ?? student.name];
    for (const lecture of data.lectures) {
      const key = `${student.id}:${lecture.id}`;
      row.push(attendance.has(key) ? "✔" : "X");
    }
    row.push(courseAttendanceScore(data, student.id));
    rows.push(row);
  }

  const workbook = XLSX.utils.book_new();
  const sheet = XLSX.utils.aoa_to_sheet(rows);
  sheet["!rows"] = [{}, { hidden: true }];
  sheet["!cols"] = [{ wch: 20 }, { wch: 28 }, ...data.lectures.map(() => ({ wch: 16 })), { wch: 16 }];
  XLSX.utils.book_append_sheet(workbook, sheet, "Gradebook");
  return workbook;
}

export function downloadGradebook(data: GradebookData, onlyStudentId?: string): void {
  const student = onlyStudentId ? data.students.find((candidate) => candidate.id === onlyStudentId) : null;
  const base = onlyStudentId
    ? `gradebook-${data.course.code}-${student?.institutional_id ?? "student"}`
    : `gradebook-${data.course.code}`;
  const filename = `${base.replace(/[^A-Za-z0-9._-]/g, "_")}.xlsx`;
  XLSX.writeFile(createGradebookWorkbook(data, onlyStudentId), filename, { bookType: "xlsx" });
}

function attendanceValue(value: unknown): "present" | "absent" | undefined {
  const normalized = cellText(value).toLocaleLowerCase();
  if (!normalized) return undefined;
  if (["✔", "✓", "true", "present", "attended", "yes", "1", "حاضر", "تم"].includes(normalized)) return "present";
  if (["x", "false", "absent", "not attended", "no", "0", "غائب", "لم يحضر"].includes(normalized)) return "absent";
  throw new Error(`Unknown attendance value "${cellText(value)}". Use TRUE or FALSE.`);
}

export function resolveGradebookStudentIds(
  entries: ParsedGradebookEntry[],
  students: GradebookStudent[],
): GradebookImportEntry[] {
  const studentIds = new Map(students.map((student) => [student.institutional_id.toLocaleLowerCase(), student.id]));
  return entries.map(({ institutional_id, ...entry }) => {
    const student_id = studentIds.get(institutional_id.toLocaleLowerCase());
    if (!student_id) throw new Error(`Student ${institutional_id} is not in this course roster.`);
    return { ...entry, student_id };
  });
}

export function parseGradebookWorkbook(buffer: ArrayBuffer, expectedCourseId: string): ParsedGradebook {
  const sheet = readWorkbook(buffer).Sheets.Gradebook;
  if (!sheet) throw new Error("The workbook needs a Gradebook worksheet exported from this course.");
  const rows = rowsFromSheet(sheet);
  const metadata = rows[1] ?? [];
  const courseId = cellText(metadata[0]).replace(/^course:/i, "");
  if (!UUID_PATTERN.test(courseId) || courseId !== expectedCourseId) {
    throw new Error("This gradebook belongs to a different course or its hidden metadata was changed.");
  }
  if (cellText(metadata[1]) !== "student_id") throw new Error("The gradebook student ID metadata is missing.");

  const columns = new Map<number, { lectureId: string }>();
  const seenColumns = new Set<string>();
  for (let column = 2; column < metadata.length; column++) {
    if (cellText(metadata[column]) === "final_score") continue;
    const match = cellText(metadata[column]).match(/^(attendance|score):([0-9a-f-]{36})$/i);
    if (!match || !UUID_PATTERN.test(match[2]!)) {
      throw new Error(`The gradebook metadata in column ${column + 1} is invalid.`);
    }
    const type = match[1]!.toLocaleLowerCase();
    const lectureId = match[2]!;
    const key = `${type}:${lectureId}`;
    if (seenColumns.has(key)) throw new Error("The workbook has duplicate lecture columns.");
    seenColumns.add(key);
    if (type === "attendance") columns.set(column, { lectureId });
  }

  const entries = new Map<string, ParsedGradebookEntry>();
  const seenStudents = new Set<string>();
  for (const [index, row] of rows.slice(2).entries()) {
    const institutionalId = cellText(row[0]);
    if (!institutionalId) continue;
    if (!ID_PATTERN.test(institutionalId)) throw new Error(`Invalid student ID on gradebook row ${index + 3}.`);
    const studentKey = institutionalId.toLocaleLowerCase();
    if (seenStudents.has(studentKey)) throw new Error(`Student ${institutionalId} appears more than once in the gradebook.`);
    seenStudents.add(studentKey);
    for (const [column, descriptor] of columns) {
      const parsed = attendanceValue(row[column]);
      if (parsed === undefined) continue;
      const key = `${studentKey}:${descriptor.lectureId}`;
      const entry = entries.get(key) ?? { institutional_id: institutionalId, lecture_id: descriptor.lectureId };
      entry.attendance = parsed;
      entries.set(key, entry);
      if (entries.size > MAX_GRADEBOOK_ROWS) throw new Error(`The import can include up to ${MAX_GRADEBOOK_ROWS} student/lecture entries.`);
    }
  }
  if (!entries.size) throw new Error("No attendance changes were found in the workbook.");
  return { courseId, entries: [...entries.values()] };
}
