import { describe, expect, it } from "vitest";
import { Identity } from "@semaphore-protocol/identity";
import { Group } from "@semaphore-protocol/group";
import { BackupError, createBackup, restoreIdentity } from "./identityBackup.ts";
import { VoteError, buildGroup, isMember } from "./vote.ts";

const election = { name: "Test", chainId: "31337", contract: "0x0000000000000000000000000000000000000001" };

describe("identity backup", () => {
  it("round-trips through the backup file", () => {
    const id = new Identity();
    const json = JSON.stringify(createBackup(id, election));
    const { identity, backup } = restoreIdentity(json);
    expect(identity.commitment).toBe(id.commitment);
    expect(backup?.election.contract).toBe(election.contract);
  });

  it("restores from a bare private key", () => {
    const id = new Identity();
    expect(restoreIdentity(`  ${id.export()}\n`).identity.commitment).toBe(id.commitment);
  });

  it("detects a damaged backup whose key doesn't match its commitment", () => {
    const backup = createBackup(new Identity(), election);
    const tampered = { ...backup, commitment: new Identity().commitment.toString() };
    expect(() => restoreIdentity(JSON.stringify(tampered))).toThrow(/damaged/);
  });

  it("rejects things that aren't backups", () => {
    for (const bad of ["", "{", '{"format":"other","privateKey":"x"}', "not a key!", JSON.stringify({ ...createBackup(new Identity(), election), version: 2 })]) {
      expect(() => restoreIdentity(bad)).toThrow(BackupError);
    }
  });

  it("never includes anything but public election info, the commitment and the key", () => {
    expect(Object.keys(createBackup(new Identity(), election)).sort()).toEqual(["commitment", "createdAt", "election", "format", "privateKey", "version"]);
  });
});

describe("voter group", () => {
  it("checks the rebuilt group against the published root and finds members", () => {
    const ids = [new Identity(), new Identity(), new Identity()];
    const members = ids.map((i) => i.commitment.toString());
    const root = new Group(ids.map((i) => i.commitment)).root.toString();
    const group = buildGroup({ groupId: "0", members, root, blockNumber: 1 });
    expect(isMember(group, ids[1])).toBe(true);
    expect(isMember(group, new Identity())).toBe(false);
    expect(() => buildGroup({ groupId: "0", members, root: "123", blockNumber: 1 })).toThrow(VoteError);
  });
});
