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

import { describe, expect, it, vi } from "vitest";
import { createAgreementService } from "@/app/services/agreement.service";

const serviceWith = (result: { error: { message: string } | null }) => {
  const supabase = { rpc: vi.fn().mockResolvedValue(result), from: vi.fn() };
  return { supabase, service: createAgreementService(supabase as never) };
};

describe("deleteAgreementAndTransaction", () => {
  it("deletes through the database function, in one call", async () => {
    const { supabase, service } = serviceWith({ error: null });
    await service.deleteAgreementAndTransaction("agreement-1");
    expect(supabase.rpc).toHaveBeenCalledExactlyOnceWith("delete_agreement_and_transaction", {
      p_agreement_id: "agreement-1",
    });
    expect(supabase.from).not.toHaveBeenCalled();
  });

  it("throws when the database refuses", async () => {
    const { service } = serviceWith({ error: { message: "Agreement not found or no longer deletable" } });
    await expect(service.deleteAgreementAndTransaction("agreement-1")).rejects.toThrow(
      "Failed to delete agreement: Agreement not found or no longer deletable"
    );
  });
});
