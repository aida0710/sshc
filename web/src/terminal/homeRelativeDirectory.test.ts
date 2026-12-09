import { describe, expect, it } from "vitest";
import { homeRelativeDirectory } from "./homeRelativeDirectory";

// sshc エンジンの HomeRelativeDirectory（internal/terminal/home_directory.go）と同じ縮め方をする。
describe("ホームの下のフォルダを ~ で始める", () => {
  it.each([
    ["/home/aida", "/home/aida", "~"],
    ["/home/aida/src/sshc", "/home/aida", "~/src/sshc"],
    ["/home/aida/src", "/home/aida/", "~/src"],
    ["/home/aida2/src", "/home/aida", "/home/aida2/src"],
    ["/srv/logs", "/home/aida", "/srv/logs"],
    ["/srv/logs", "", "/srv/logs"],
    ["/srv/logs", "/", "/srv/logs"],
    ["C:/Users/r100/src/api", "C:/Users/r100", "~/src/api"],
    ["/C:/Users/r100/src/api", "C:/Users/r100", "~/src/api"],
    ["C:\\Users\\r100\\src\\api", "C:/Users/r100", "~/src/api"],
    ["c:/users/R100/src", "C:\\Users\\r100", "~/src"],
    ["C:/Users/r100", "C:/Users/r100", "~"],
    ["C:/Users/r1000/src", "C:/Users/r100", "C:/Users/r1000/src"],
    ["D:/Users/r100/src", "C:/Users/r100", "D:/Users/r100/src"],
  ])("%s（ホーム %s）は %s", (directory, home, shown) => {
    expect(homeRelativeDirectory(directory, home)).toBe(shown);
  });

  it("ホームが分からなければ、そのまま出す", () => {
    expect(homeRelativeDirectory("/config/src/api", undefined)).toBe("/config/src/api");
  });
});
