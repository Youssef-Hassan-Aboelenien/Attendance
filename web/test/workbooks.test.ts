import { describe, expect, it } from "vitest";
import * as XLSX from "@e965/xlsx";
import {
  createGradebookWorkbook,
  createRosterTemplate,
  courseAttendanceScore,
  parseGradebookWorkbook,
  parseRosterWorkbook,
  detectRosterColumns,
  resolveGradebookStudentIds,
  type GradebookData,
} from "../src/lib/workbooks";

function workbookBytes(workbook: XLSX.WorkBook): ArrayBuffer {
  return XLSX.write(workbook, { bookType: "xlsx", type: "array" }) as ArrayBuffer;
}

describe("Excel roster workbooks", () => {
  it("reads supported headers, preserves text IDs and optional Arabic names", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      ["Student Number", "Full Name"],
      ["000123", "يوسف حسن"],
      ["20240002", ""],
      ["", "Ignored row"],
    ]), "Students");

    expect(parseRosterWorkbook(workbookBytes(workbook))).toEqual([
      { institutional_id: "000123", name: "يوسف حسن" },
      { institutional_id: "20240002" },
    ]);
  });

  it("infers two-digit student numbers and neighboring Arabic names without headers", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      [11, "اسماعيل احمد قنباوي", "ignore"],
      [22, "خالد كتشميري", "exception"],
      [33, "محمد سمبل", ""],
      [44, "عثمان عبدالجليل ششة", ""],
      [55, "يعقوب فهد الدين دبازة", ""],
      [66, "خضر كورتية", ""],
    ]), "Sheet1");

    expect(parseRosterWorkbook(workbookBytes(workbook))).toEqual([
      { institutional_id: "11", name: "اسماعيل احمد قنباوي" },
      { institutional_id: "22", name: "خالد كتشميري" },
      { institutional_id: "33", name: "محمد سمبل" },
      { institutional_id: "44", name: "عثمان عبدالجليل ششة" },
      { institutional_id: "55", name: "يعقوب فهد الدين دبازة" },
      { institutional_id: "66", name: "خضر كورتية" },
    ]);
  });

  it("deprioritizes sequential row numbers and exposes alternative text-column choices", () => {
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, XLSX.utils.aoa_to_sheet([
      [1, "Record 1", 30011, "علي محمد", "CS", "exception"],
      [2, "Record 2", 30022, "منى أحمد", "رياضيات", ""],
      [3, "Record 3", 30033, "يوسف حسن", "حاسب", ""],
      [4, "Record 4", 30044, "سارة علي", "CS", ""],
      [5, "Record 5", 30055, "فهد أحمد", "رياضيات", ""],
      [6, "Record 6", 30066, "مريم حسن", "حاسب", ""],
    ]), "Sheet1");
    const bytes = workbookBytes(workbook);
    const candidates = detectRosterColumns(bytes);

    expect(candidates.length).toBeGreaterThan(1);
    const nameCandidate = candidates.find((candidate) => candidate.idColumn === 2 && candidate.nameColumn === 3);
    expect(nameCandidate).toMatchObject({
      idColumn: 2,
      nameColumn: 3,
      likelySerial: false,
    });
    expect(candidates.find((candidate) => candidate.idColumn === 0)).toMatchObject({
      likelySerial: true,
    });
    expect(parseRosterWorkbook(bytes, nameCandidate!.key)).toEqual([
      { institutional_id: "30011", name: "علي محمد" },
      { institutional_id: "30022", name: "منى أحمد" },
      { institutional_id: "30033", name: "يوسف حسن" },
      { institutional_id: "30044", name: "سارة علي" },
      { institutional_id: "30055", name: "فهد أحمد" },
      { institutional_id: "30066", name: "مريم حسن" },
    ]);

    const departmentCandidate = candidates.find((candidate) => candidate.idColumn === 2 && candidate.nameColumn === 4);
    expect(departmentCandidate).toBeDefined();
    expect(parseRosterWorkbook(bytes, departmentCandidate!.key)).toEqual([
      { institutional_id: "30011", name: "CS" },
      { institutional_id: "30022", name: "رياضيات" },
      { institutional_id: "30033", name: "حاسب" },
      { institutional_id: "30044", name: "CS" },
      { institutional_id: "30055", name: "رياضيات" },
      { institutional_id: "30066", name: "حاسب" },
    ]);
    expect(candidates.some((candidate) => candidate.nameColumn === 5)).toBe(false);
  });

  it("creates a roster template with no instructions worksheet", () => {
    expect(createRosterTemplate().SheetNames).toEqual(["Students"]);
  });

  it("allows unmatched files to be reviewed and keeps duplicate rows for teacher correction", () => {
    const missingHeader = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(missingHeader, XLSX.utils.aoa_to_sheet([["Name"], ["Ali"]]), "Students");
    expect(parseRosterWorkbook(workbookBytes(missingHeader))).toEqual([]);

    const invalidId = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(invalidId, XLSX.utils.aoa_to_sheet([
      ["Student ID", "Name"], ["invalid id", "Ali"],
    ]), "Students");
    expect(parseRosterWorkbook(workbookBytes(invalidId))).toEqual([]);

    const conflictingNames = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(conflictingNames, XLSX.utils.aoa_to_sheet([
      ["Student ID", "Name"], ["STU-1", "Ali"], ["stu-1", "Mona"],
    ]), "Students");
    expect(parseRosterWorkbook(workbookBytes(conflictingNames))).toEqual([
      { institutional_id: "STU-1", name: "Ali" },
      { institutional_id: "stu-1", name: "Mona" },
    ]);
  });
});

describe("Excel gradebooks", () => {
  const data: GradebookData = {
    course: { id: "11111111-1111-4111-8111-111111111111", code: "CS101", name: "Intro to CS" },
    students: [
      { id: "22222222-2222-4222-8222-222222222222", institutional_id: "000123", name: "يوسف حسن", roster_name: "يوسف حسن" },
      { id: "33333333-3333-4333-8333-333333333333", institutional_id: "STU-2", name: "STU-2", roster_name: null },
    ],
    lectures: [
      { id: "44444444-4444-4444-8444-444444444444", title: "Lecture 1", scheduled_start: 1_800_000_000_000, status: "closed" },
      { id: "55555555-5555-4555-8555-555555555555", title: "Lecture 2", scheduled_start: 1_800_086_400_000, status: "closed" },
    ],
    attendance: [{ student_id: "22222222-2222-4222-8222-222222222222", lecture_id: "44444444-4444-4444-8444-444444444444" }],
  };

  it("exports only lecture attendance, check/x marks and the calculated attendance ratio", () => {
    const workbook = createGradebookWorkbook(data);
    expect(workbook.SheetNames).toEqual(["Gradebook"]);
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Gradebook!, { header: 1, raw: false, defval: "" });
    expect(rows[0]).toEqual(["Student ID", "Student name", "L1 Attendance", "L2 Attendance", "Final score"]);
    expect(rows[2]).toEqual(["000123", "يوسف حسن", "✔", "X", "1/2"]);
    expect(rows[3]).toEqual(["STU-2", "STU-2", "X", "X", "0/2"]);
    expect(rows[0]).not.toContain("L1 Score");
    expect(rows[0]).not.toContain("L2 Score");

    const parsed = parseGradebookWorkbook(workbookBytes(workbook), data.course.id);
    expect(parsed.courseId).toBe(data.course.id);
    expect(parsed.entries).toEqual([
      {
        institutional_id: "000123",
        lecture_id: "44444444-4444-4444-8444-444444444444",
        attendance: "present",
      },
      {
        institutional_id: "000123",
        lecture_id: "55555555-5555-4555-8555-555555555555",
        attendance: "absent",
      },
      {
        institutional_id: "STU-2",
        lecture_id: "44444444-4444-4444-8444-444444444444",
        attendance: "absent",
      },
      {
        institutional_id: "STU-2",
        lecture_id: "55555555-5555-4555-8555-555555555555",
        attendance: "absent",
      },
    ]);
    expect(resolveGradebookStudentIds(parsed.entries, data.students)).toEqual([
      {
        student_id: data.students[0]!.id,
        lecture_id: "44444444-4444-4444-8444-444444444444",
        attendance: "present",
      },
      {
        student_id: data.students[0]!.id,
        lecture_id: "55555555-5555-4555-8555-555555555555",
        attendance: "absent",
      },
      {
        student_id: data.students[1]!.id,
        lecture_id: "44444444-4444-4444-8444-444444444444",
        attendance: "absent",
      },
      {
        student_id: data.students[1]!.id,
        lecture_id: "55555555-5555-4555-8555-555555555555",
        attendance: "absent",
      },
    ]);
    expect(courseAttendanceScore(data, data.students[0]!.id)).toBe("1/2");
    expect(courseAttendanceScore(data, data.students[1]!.id)).toBe("0/2");
  });

  it("rejects gradebook rows for students not in the course roster", () => {
    expect(() => resolveGradebookStudentIds([
      { institutional_id: "UNKNOWN", lecture_id: data.lectures[0]!.id, attendance: "present" },
    ], data.students)).toThrow(/not in this course roster/);
  });

  it("exports a single-student workbook with the same attendance-only columns and score", () => {
    const workbook = XLSX.read(workbookBytes(createGradebookWorkbook(data, data.students[0]!.id)), { type: "array" });
    const rows = XLSX.utils.sheet_to_json<unknown[]>(workbook.Sheets.Gradebook!, { header: 1, raw: false, defval: "" });
    expect(rows).toHaveLength(3);
    expect(rows[0]).toEqual(["Student ID", "Student name", "L1 Attendance", "L2 Attendance", "Final score"]);
    expect(rows[2]).toEqual(["000123", "يوسف حسن", "✔", "X", "1/2"]);
  });

  it("rejects another course and invalid attendance values", () => {
    const bytes = workbookBytes(createGradebookWorkbook(data));
    expect(() => parseGradebookWorkbook(bytes, "99999999-9999-4999-8999-999999999999")).toThrow(/different course/);

    const workbook = createGradebookWorkbook(data);
    const sheet = workbook.Sheets.Gradebook!;
    sheet["C3"] = { t: "s", v: "maybe" };
    expect(() => parseGradebookWorkbook(workbookBytes(workbook), data.course.id)).toThrow(/Unknown attendance value/);

  });
});
