-- Copyright 2026 Circle Internet Group, Inc.  All rights reserved.
--
-- Licensed under the Apache License, Version 2.0 (the "License");
-- you may not use this file except in compliance with the License.
-- You may obtain a copy of the License at
--
--     http://www.apache.org/licenses/LICENSE-2.0
--
-- Unless required by applicable law or agreed to in writing, software
-- distributed under the License is distributed on an "AS IS" BASIS,
-- WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
-- See the License for the specific language governing permissions and
-- limitations under the License.
--
-- SPDX-License-Identifier: Apache-2.0

-- Delete an agreement and its pending deploy transaction in one database transaction.
--
-- Uploading a contract creates the agreement and a PENDING DEPLOY_CONTRACT transaction
-- with no Circle id yet. Deleting the agreement from the client took two requests, so a
-- failure in the second one left that transaction behind, PENDING forever.
--
-- SECURITY INVOKER, so the existing row level security decides what the caller may
-- delete: only the depositor's own INITIATED agreement ("Depositors can delete
-- uninitiated agreements") and only their own transaction ("Users can delete their own
-- transactions"). The transaction id comes from the deleted agreement, never from the
-- caller, and the transaction goes only while Circle does not know about it.
CREATE OR REPLACE FUNCTION public.delete_agreement_and_transaction(p_agreement_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = ''
AS $$
DECLARE
    v_transaction_id uuid;
BEGIN
    DELETE FROM public.escrow_agreements
    WHERE id = p_agreement_id
    RETURNING transaction_id INTO v_transaction_id;

    -- Row level security hides agreements the caller may not delete, without an error,
    -- so a missing agreement and a forbidden one look the same here.
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Agreement not found or no longer deletable'
            USING ERRCODE = 'insufficient_privilege';
    END IF;

    -- Any error here rolls back the agreement delete above.
    DELETE FROM public.transactions
    WHERE id = v_transaction_id
      AND transaction_type = 'DEPLOY_CONTRACT'
      AND status = 'PENDING'
      AND circle_transaction_id IS NULL;
END;
$$;

-- Signed-in users only. Supabase grants EXECUTE on new public functions to anon too.
REVOKE EXECUTE ON FUNCTION public.delete_agreement_and_transaction(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_agreement_and_transaction(uuid) TO authenticated;
