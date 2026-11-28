import { describe, expect, test } from "bun:test";
import { dataDir, dbPath } from "./paths.ts";

describe("dataDir", () => {
  test("LEARN_HOME wins on every platform", () => {
    for (const platform of ["linux", "darwin", "win32"] as const) {
      expect(dataDir({ env: { LEARN_HOME: "/custom/learn", XDG_DATA_HOME: "/xdg", APPDATA: "C:\\AppData" }, platform, home: "/home/u" }))
        .toBe("/custom/learn");
    }
  });
  test("an empty LEARN_HOME is ignored", () => {
    expect(dataDir({ env: { LEARN_HOME: "" }, platform: "linux", home: "/home/u" })).toBe("/home/u/.local/share/learn");
  });
  test("Linux uses XDG_DATA_HOME, else ~/.local/share", () => {
    expect(dataDir({ env: { XDG_DATA_HOME: "/xdg/data" }, platform: "linux", home: "/home/u" })).toBe("/xdg/data/learn");
    expect(dataDir({ env: {}, platform: "linux", home: "/home/u" })).toBe("/home/u/.local/share/learn");
  });
  test("macOS uses ~/Library/Application Support", () => {
    expect(dataDir({ env: { XDG_DATA_HOME: "/xdg" }, platform: "darwin", home: "/Users/u" }))
      .toBe("/Users/u/Library/Application Support/learn");
  });
  test("Windows uses %APPDATA%, else the roaming folder under home", () => {
    expect(dataDir({ env: { APPDATA: "C:\\Users\\u\\AppData\\Roaming" }, platform: "win32", home: "C:\\Users\\u" }))
      .toBe("C:\\Users\\u\\AppData\\Roaming\\learn");
    expect(dataDir({ env: {}, platform: "win32", home: "C:\\Users\\u" })).toBe("C:\\Users\\u\\AppData\\Roaming\\learn");
  });
});

describe("dbPath", () => {
  test("is learn.db inside the data directory", () => {
    expect(dbPath({ env: {}, platform: "linux", home: "/home/u" })).toBe("/home/u/.local/share/learn/learn.db");
    expect(dbPath({ env: { APPDATA: "C:\\AppData" }, platform: "win32", home: "C:\\Users\\u" })).toBe("C:\\AppData\\learn\\learn.db");
  });
});
