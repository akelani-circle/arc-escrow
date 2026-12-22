/**
 * Copyright 2026 Circle Internet Group, Inc.  All rights reserved.
 *
 * Licensed under the Apache License, Version 2.0 (the "License");
 * you may not use this file except in compliance with the License.
 * You may obtain a copy of the License at
 *
 *     http://www.apache.org/licenses/LICENSE-2.0
 *
 * Unless required by applicable law or agreed to in writing, software
 * distributed under the License is distributed on an "AS IS" BASIS,
 * WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
 * See the License for the specific language governing permissions and
 * limitations under the License.
 *
 * SPDX-License-Identifier: Apache-2.0
 */

import { randomUUID } from "crypto";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { cleanup, createAgreement, createPerson, createTransaction, service, type Person } from "./helpers";

// The real routes and the real database. Only the session and Circle are stand-ins.
const session = vi.hoisted(() => ({ client: null as unknown }));
const pay = vi.hoisted(() => vi.fn());
vi.mock("@/lib/supabase/server-client", () => ({
  createSupabaseServerClient: async () => session.client,
}));
vi.mock("@/lib/utils/smart-contract-platform-client", () => ({
  circleContractSdk: {
    getContract: async () => ({ data: { contract: { contractAddress: "0x" + "99".repeat(20) } } }),
  },
}));
vi.mock("@/lib/utils/developer-controlled-wallets-client", () => ({
  circleDeveloperSdk: { createContractExecutionTransaction: pay },
}));

import { POST as approve } from "@/app/api/contracts/escrow/deposit/approve/route";
import { POST as deposit } from "@/app/api/contracts/escrow/deposit/route";

let alice: Person;
let bob: Person;

beforeAll(async () => {
  [alice, bob] = await Promise.all([createPerson(), createPerson()]);
  session.client = alice.client;
});
afterAll(cleanup);

beforeEach(() => {
  pay.mockReset();
  // Slow, like the real one, so that simultaneous requests overlap.
  pay.mockImplementation(async () => {
    await new Promise((resolve) => setTimeout(resolve, 200));
    return { data: { id: randomUUID(), state: "INITIATED" } };
  });
});

const AT_ONCE = 10;

async function openAgreement() {
  const circleContractId = randomUUID();
  const { id } = await createAgreement(alice, bob, {
    status: "OPEN",
    circle_contract_id: circleContractId,
  });
  return { id, circleContractId };
}

const send = async (route: typeof deposit, circleContractId: string) =>
  (
    await route(
      new NextRequest("http://localhost/api/x", {
        method: "POST",
        body: JSON.stringify({ circleContractId }),
      })
    )
  ).status;

const sendMany = async (route: typeof deposit, circleContractId: string) =>
  (await Promise.all(Array.from({ length: AT_ONCE }, () => send(route, circleContractId)))).sort();

const oneWinner = [201, ...Array(AT_ONCE - 1).fill(409)];

/** What Circle's webhook does when a transaction reaches a final state. */
async function settle(agreementId: string, type: string, status: "COMPLETE" | "FAILED") {
  const { error } = await service
    .from("transactions")
    .update({ status })
    .eq("escrow_agreement_id", agreementId)
    .eq("transaction_type", type)
    .eq("status", "PENDING");
  if (error) throw error;
  if (status === "FAILED") {
    await service.from("escrow_agreements").update({ status: "OPEN" }).eq("id", agreementId);
  }
}

async function approveAndSettle({ id, circleContractId }: { id: string; circleContractId: string }) {
  expect(await send(approve, circleContractId)).toBe(201);
  await settle(id, "DEPOSIT_APPROVAL", "COMPLETE");
  pay.mockClear();
}

describe("depositing", () => {
  it("creates one approval for many simultaneous requests", async () => {
    const { circleContractId } = await openAgreement();
    expect(await sendMany(approve, circleContractId)).toEqual(oneWinner);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  it("sends one deposit for many simultaneous requests, and none afterwards", async () => {
    const agreement = await openAgreement();
    await approveAndSettle(agreement);

    expect(await sendMany(deposit, agreement.circleContractId)).toEqual(oneWinner);
    expect(await send(deposit, agreement.circleContractId)).toBe(409);
    expect(pay).toHaveBeenCalledTimes(1);

    const { data } = await service
      .from("transactions")
      .select("id")
      .eq("escrow_agreement_id", agreement.id)
      .eq("transaction_type", "DEPOSIT_PAYMENT");
    expect(data).toHaveLength(1);
  });

  it("sends nothing before the approval completes", async () => {
    const { circleContractId } = await openAgreement();
    expect(await send(deposit, circleContractId)).toBe(409);
    await send(approve, circleContractId);
    pay.mockClear();
    expect(await send(deposit, circleContractId)).toBe(409);
    expect(pay).not.toHaveBeenCalled();
  });

  it("allows one more deposit, after a new approval, when the deposit FAILED", async () => {
    const agreement = await openAgreement();
    await approveAndSettle(agreement);
    await send(deposit, agreement.circleContractId);
    await settle(agreement.id, "DEPOSIT_PAYMENT", "FAILED");

    // The first approval stays used.
    expect(await send(deposit, agreement.circleContractId)).toBe(409);

    await approveAndSettle(agreement);
    expect(await sendMany(deposit, agreement.circleContractId)).toEqual(oneWinner);
    expect(pay).toHaveBeenCalledTimes(1);
  });

  it("allows a new approval when the approval FAILED", async () => {
    const agreement = await openAgreement();
    await send(approve, agreement.circleContractId);
    await settle(agreement.id, "DEPOSIT_APPROVAL", "FAILED");
    expect(await send(deposit, agreement.circleContractId)).toBe(409);

    await approveAndSettle(agreement);
    expect(await send(deposit, agreement.circleContractId)).toBe(201);
  });

  it("can be retried, with the same key, when Circle did not answer", async () => {
    const agreement = await openAgreement();
    await approveAndSettle(agreement);
    pay.mockRejectedValueOnce(new Error("timeout"));

    expect(await send(deposit, agreement.circleContractId)).toBe(500);
    expect(await sendMany(deposit, agreement.circleContractId)).toEqual(oneWinner);

    const keys = pay.mock.calls.map(([request]) => request.idempotencyKey);
    expect(keys).toHaveLength(2);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
  });

  it("ignores an approval recorded by the other party", async () => {
    const agreement = await openAgreement();
    await createTransaction(bob, {
      escrow_agreement_id: agreement.id,
      transaction_type: "DEPOSIT_APPROVAL",
      status: "COMPLETE",
    });
    expect(await send(deposit, agreement.circleContractId)).toBe(409);
    expect(pay).not.toHaveBeenCalled();
  });

  it("does not let users clear the record of the approval that was used", async () => {
    const agreement = await openAgreement();
    const { error } = await alice.client
      .from("escrow_agreements")
      .update({ deposit_approval_id: null })
      .eq("id", agreement.id);
    expect(error?.code).toBe("42501");
  });
});
