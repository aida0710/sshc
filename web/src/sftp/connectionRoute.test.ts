import { describe, expect, it } from "vitest";
import { connectionRoute } from "./connectionRoute";

describe("connectionRoute", () => {
  it("is where the routes of a connection begin at an engine", () => {
    expect(connectionRoute("/api/v1", "r100")).toBe("/api/v1/sftp/r100");
    expect(connectionRoute("/api/v1/engines/mirage", "pelican.lab")).toBe("/api/v1/engines/mirage/sftp/pelican.lab");
  });

  it("escapes a name written by hand that a path cannot hold as it is", () => {
    expect(connectionRoute("/api/v1", "a/b?c")).toBe("/api/v1/sftp/a%2Fb%3Fc");
  });

  it("refuses a connection named after a fixed route, and takes a different spelling", () => {
    for (const alias of ["local", "media", "media-tickets"]) {
      expect(() => connectionRoute("/api/v1", alias)).toThrow(expect.objectContaining({ code: "sftp_alias_reserved" }));
    }
    expect(connectionRoute("/api/v1", "Local")).toBe("/api/v1/sftp/Local");
  });
});
