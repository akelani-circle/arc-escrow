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

"use client";

import type { PostgrestError } from "@supabase/supabase-js";
import type { EscrowAgreement, Transaction } from "@/types/database.types";
import type { EscrowListProps, EscrowAgreementWithDetails } from "@/types/escrow";
import { useEffect, useCallback, useState } from "react";
import { RotateCw } from "lucide-react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "sonner";
import { useEscrowAgreements } from "@/app/hooks/useEscrowAgreements";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser-client";
import EscrowAgreementsTable from "@/components/agreements-table";
import { watchTable } from "@/lib/watch-table";


const supabase = createSupabaseBrowserClient();

export const EscrowAgreements = (props: EscrowListProps) => {
  const { agreements, loading, error, refresh } = useEscrowAgreements(props);
  const [createdAgreementId, setCreatedAgreementId] = useState<string>();

  const depositFunds = async (agreement: EscrowAgreementWithDetails) => {
    try {
      const response = await fetch(`/api/contracts/escrow/deposit`, {
        method: "POST",
        body: JSON.stringify({
          circleContractId: agreement.circle_contract_id
        }),
        headers: {
          "Content-Type": "application/json"
        }
      });

      // Another tab already sent this deposit, or it has even completed since.
      if (response.status === 409) {
        refresh();
        return;
      }

      const parsedResponse = await response.json();

      if (parsedResponse.error) {
        toast.error("Failed to deposit funds into smart contract", {
          description: parsedResponse.error
        });

        return;
      }

      refresh();
    } catch (error) {
      console.error("Deposit operation failed:", error);
      toast.error("Failed to complete deposit operation");
    }
  }

  const updateAgreementRefundStatus = useCallback(async (transaction: Transaction) => {
    const { data: agreementUser, error: agreementUserError } = await supabase
      .from("profiles")
      .select("id")
      .eq("auth_user_id", props.userId)
      .single();

    if (agreementUserError) {
      console.error("Could not retrieve the currently logged in user id:", agreementUserError);
      toast.error("Could not retrieve the currently logged in user id", {
        description: agreementUserError.message
      });

      return;
    }

    const isRefundAuthor = agreementUser.id === transaction.profile_id;

    if (!isRefundAuthor) return;

    const refundStatus = transaction.status;

    console.log("Deposit refund status update:", refundStatus);
    toast.info(`Deposit refund status update: ${refundStatus}`);

    if (refundStatus === "FAILED" || refundStatus === "COMPLETE") {
      refresh();
      return;
    }
  }, [supabase, refresh]);

  const updateAgreementReleaseStatus = useCallback(async (transaction: Transaction) => {
    const { data: agreementUser, error: agreementUserError } = await supabase
      .from("profiles")
      .select("id")
      .eq("auth_user_id", props.userId)
      .single();

    if (agreementUserError) {
      console.error("Could not retrieve the currently logged in user id:", agreementUserError);
      toast.error("Could not retrieve the currently logged in user id", {
        description: agreementUserError.message
      });

      return;
    }

    const isBeneficiary = agreementUser.id === transaction.profile_id;

    if (!isBeneficiary) return;

    const fundsReleaseStatus = transaction.status;

    console.log("Funds release status update:", fundsReleaseStatus);
    toast.info(`Funds release status update: ${fundsReleaseStatus}`);

    if (fundsReleaseStatus === "FAILED") {
      refresh();
      return;
    }

    if (fundsReleaseStatus !== "COMPLETE") return;
  }, [supabase, refresh]);

  const updateAgreementDepositApprovalStatus = useCallback(async (transaction: Transaction) => {
    const { data: agreementUser, error: agreementUserError } = await supabase
      .from("profiles")
      .select("id")
      .eq("auth_user_id", props.userId)
      .single();

    if (agreementUserError) {
      console.error("Could not retrieve the currently logged in user id:", agreementUserError);
      toast.error("Could not retrieve the currently logged in user id", {
        description: agreementUserError.message
      });

      return;
    }

    const isDepositAuthor = agreementUser.id === transaction.profile_id;

    if (!isDepositAuthor) return;

    const fundsDepositStatus = transaction.status;

    console.log("Funds deposit approval status update:", fundsDepositStatus);
    toast.info(`Funds deposit approval status update: ${fundsDepositStatus}`);

    if (fundsDepositStatus === "FAILED") {
      refresh();
      return;
    }

    if (fundsDepositStatus !== "COMPLETE") return;

    const { data: agreement, error: agreementError } = await supabase
      .from("escrow_agreements")
      .select()
      .eq("id", transaction.escrow_agreement_id)
      .single() as { data: EscrowAgreementWithDetails, error: PostgrestError | null };

    if (agreementError) {
      console.error("Error retrieving agreement details", agreementError);
      toast.error("Error retrieving agreement details", {
        description: agreementError.message
      });

      return;
    }

    await depositFunds(agreement);
  }, [supabase]);

  const updateAgreementDepositStatus = useCallback(async (transaction: Transaction) => {
    const { data: agreementUser, error: agreementUserError } = await supabase
      .from("profiles")
      .select("id")
      .eq("auth_user_id", props.userId)
      .single();

    if (agreementUserError) {
      console.error("Could not retrieve the currently logged in user id:", agreementUserError);
      toast.error("Could not retrieve the currently logged in user id", {
        description: agreementUserError.message
      });

      return;
    }

    const isDepositAuthor = agreementUser.id === transaction.profile_id;

    if (!isDepositAuthor) return;

    const fundsDepositStatus = transaction.status;

    console.log("Funds deposit status update:", fundsDepositStatus);
    toast.info(`Funds deposit status update: ${fundsDepositStatus}`);

    if (fundsDepositStatus === "FAILED") {
      refresh();
      return;
    }

    if (fundsDepositStatus !== "COMPLETE") return;

    refresh();
  }, [supabase, refresh]);

  const updateAgreementsDeploymentStatus = useCallback(async (updatedAgreement: EscrowAgreement) => {
    const { data: agreementUsers, error: agreementUsersError } = await supabase
      .from("escrow_agreements")
      .select(`
        beneficiary_wallet_id,
        depositor_wallet_id,
        depositor_wallet:wallets!depositor_wallet_id(
          profile_id,
          wallet_address,
          profiles:profiles!wallets_profile_id_fkey (
            name,
            auth_user_id
          )
        ),
        beneficiary_wallet:wallets!beneficiary_wallet_id(
          profile_id,
          wallet_address,
          profiles:profiles!wallets_profile_id_fkey (
            name,
            auth_user_id
          )
        )
      `)
      .eq("id", updatedAgreement.id)
      .single() as { data: EscrowAgreementWithDetails, error: PostgrestError | null };

    if (agreementUsersError) {
      console.error("Could not find an agreement linked to the given transaction", agreementUsersError);
      return;
    }

    const userIds = [
      agreementUsers.depositor_wallet?.profiles?.auth_user_id,
      agreementUsers.beneficiary_wallet?.profiles?.auth_user_id
    ]

    const isUserInvolvedInAgreement = userIds.includes(props.userId);

    if (!isUserInvolvedInAgreement) return;

    const smartContractDeploymentStatus = updatedAgreement.status;

    if (smartContractDeploymentStatus === "INITIATED") return;

    console.log("Smart contract status update:", smartContractDeploymentStatus);
    toast.info(`Smart contract status update: ${smartContractDeploymentStatus}`);

    const shouldRefresh = ["PENDING", "OPEN"].includes(smartContractDeploymentStatus);

    if (!shouldRefresh) return

    refresh();
  }, [supabase, refresh]);

  useEffect(
    () =>
      watchTable<Transaction>(
        supabase,
        { table: "transactions", compare: ["status"] },
        (changes) => {
          for (const change of changes) {
            if (change.type === "DELETE") continue;
            // Every transaction starts out PENDING. A new one with another status has
            // already been updated since, which happens between two polls.
            if (change.type === "INSERT" && change.row.status === "PENDING") continue;

            switch (change.row.transaction_type) {
              case "DEPOSIT_APPROVAL":
                updateAgreementDepositApprovalStatus(change.row);
                break;
              case "DEPOSIT_PAYMENT":
                updateAgreementDepositStatus(change.row);
                break;
              case "RELEASE_PAYMENT":
                updateAgreementReleaseStatus(change.row);
                break;
              case "DEPOSIT_REFUND":
                updateAgreementRefundStatus(change.row);
                break;
            }
          }
        }
      ),
    [
      updateAgreementDepositApprovalStatus,
      updateAgreementDepositStatus,
      updateAgreementReleaseStatus,
      updateAgreementRefundStatus,
    ]
  );

  useEffect(
    () =>
      watchTable<EscrowAgreement>(
        supabase,
        { table: "escrow_agreements", compare: ["status", "circle_contract_id"] },
        (changes) => {
          for (const change of changes) {
            if (change.type === "UPDATE") {
              updateAgreementsDeploymentStatus(change.row);
              continue;
            }
            if (change.type === "INSERT") setCreatedAgreementId(change.row.id);
            refresh();
          }
        }
      ),
    [updateAgreementsDeploymentStatus, refresh]
  );

  if (error) {
    return (
      <Card className="break-inside-avoid mb-4 w-full">
        <CardHeader>
          <CardTitle>Escrow Agreements</CardTitle>
        </CardHeader>
        <CardContent>
          <div className="text-center text-destructive py-4">
            <p>{error}</p>
            <Button variant="outline" onClick={refresh} className="mt-2">
              Try Again
            </Button>
          </div>
        </CardContent>
      </Card>
    );
  };

  return (
    <Card className="break-inside-avoid mb-4 w-full">
      <CardHeader className="flex flex-row items-center justify-between">
        {loading ? (
          <Skeleton className="w-[250px] h-[24px] rounded-full" />
        ) : (
          <CardTitle>Escrow Agreements</CardTitle>
        )}
        {loading ? (
          <Skeleton className="w-[32px] h-[32px] rounded-full" />
        ) : (
          <Button variant="ghost" size="icon" onClick={refresh}>
            <RotateCw className="h-4 w-4" />
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {agreements.length === 0 ? (
          <div className="text-center text-muted-foreground py-4">
            {loading ? (
              <Skeleton className="w-[160px] h-[24px] rounded-full" />
            ) : (
              <p>No agreements found</p>
            )}
          </div>
        ) : (
          <div className="space-y-4">
            <EscrowAgreementsTable
              agreements={agreements}
              profileId={props.profileId}
              userId={props.userId}
              createdAgreementId={createdAgreementId}
              refresh={refresh}
            />
          </div>
        )}
      </CardContent>
    </Card>
  );
};
