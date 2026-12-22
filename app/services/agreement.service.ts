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

import { SupabaseClient } from "@supabase/supabase-js";
import { EscrowAgreement } from "@/types/agreements";

export const createAgreementService = (supabase: SupabaseClient) => ({
  async createTransaction(params: {
    walletId: string;
    circleTransactionId?: string;
    escrowAgreementId?: string;
    transactionType?: string;
    profileId: string;
    amount: number;
    description: string;
  }) {
    const { data: transaction, error } = await supabase
      .from("transactions")
      .insert({
        wallet_id: params.walletId,
        profile_id: params.profileId,
        circle_transaction_id: params.circleTransactionId,
        escrow_agreement_id: params.escrowAgreementId,
        transaction_type: params.transactionType || "DEPLOY_CONTRACT",
        amount: params.amount,
        currency: "USD",
        status: "PENDING",
        description: params.description,
      })
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to create transaction: ${error.message}`);
    }

    return transaction;
  },

  async createAgreement(params: {
    beneficiaryWalletId: string;
    depositorWalletId: string;
    transactionId: string;
    terms: EscrowAgreement["terms"];
  }): Promise<EscrowAgreement> {
    const { data: agreement, error } = await supabase
      .from("escrow_agreements")
      .insert({
        beneficiary_wallet_id: params.beneficiaryWalletId,
        depositor_wallet_id: params.depositorWalletId,
        transaction_id: params.transactionId,
        status: "INITIATED",
        terms: params.terms,
      })
      .select()
      .single();

    if (error) {
      throw new Error(`Failed to create agreement: ${error.message}`);
    }

    return agreement;
  },

  async updateAgreementTerms(agreementId: string, terms: EscrowAgreement["terms"]): Promise<void> {
    const { error } = await supabase
      .from("escrow_agreements")
      .update({ terms })
      .eq("id", agreementId);

    if (error) {
      throw new Error(`Failed to update agreement: ${error.message}`);
    }
  },

  /**
   * Deletes an agreement and its pending deploy transaction, all or nothing (see
   * the delete_agreement_and_transaction migration). The transaction is removed only
   * while it is a PENDING DEPLOY_CONTRACT with no Circle id.
   */
  async deleteAgreementAndTransaction(agreementId: string): Promise<void> {
    const { error } = await supabase.rpc("delete_agreement_and_transaction", {
      p_agreement_id: agreementId,
    });

    if (error) {
      throw new Error(`Failed to delete agreement: ${error.message}`);
    }
  },
});
