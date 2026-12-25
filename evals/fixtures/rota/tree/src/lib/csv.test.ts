import { describe, expect, it } from "vitest";

import { csvCell, csvRow, toCsv } from "./csv";

describe("csvCell", () => {
  it("leaves plain text and numbers alone", () => {
    expect(csvCell("Barista")).toBe("Barista");
    expect(csvCell(7.5)).toBe("7.5");
    expect(csvCell(0)).toBe("0");
  });

  it("writes nothing for missing values", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
    expect(csvCell(Number.NaN)).toBe("");
  });

  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("Nguyen, Anh")).toBe('"Nguyen, Anh"');
    expect(csvCell('The "Local"')).toBe('"The ""Local"""');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
  });

  it("stops a spreadsheet reading text as a formula", () => {
    expect(csvCell("=SUM(A1:A9)")).toBe("'=SUM(A1:A9)");
    expect(csvCell("+61 400 000 000")).toBe("'+61 400 000 000");
    expect(csvCell("@home")).toBe("'@home");
  });
});

describe("toCsv", () => {
  it("joins cells and rows", () => {
    expect(csvRow(["a", 1, null])).toBe("a,1,");
    expect(toCsv(["Name", "Hours"], [["Anh", 7.5], ["Bo", 4]])).toBe(
      "Name,Hours\r\nAnh,7.5\r\nBo,4\r\n",
    );
  });

  it("writes just the header when there are no rows", () => {
    expect(toCsv(["Name"], [])).toBe("Name\r\n");
  });
});
