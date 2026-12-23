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

-- Remember which deposit approval an agreement's latest deposit was sent for.
--
-- The deposit route sends USDC as soon as the approval completes. Two tabs, a repeated
-- event or two simultaneous requests could each send it. The route now claims the
-- approval by writing its id here in a single UPDATE before it calls Circle, so only one
-- request per approval can win. Retrying after a FAILED deposit needs a new approval,
-- which has a new id.
--
-- Not a foreign key: this is a record of what was used, even if that row is deleted.
-- Users cannot write it: they may only update `terms` (see migration 20260918120000).
ALTER TABLE public.escrow_agreements ADD COLUMN deposit_approval_id uuid;

-- Deposits sent before this migration have used up their approval too.
UPDATE public.escrow_agreements a
SET deposit_approval_id = (
    SELECT t.id
    FROM public.transactions t
    WHERE t.escrow_agreement_id = a.id
      AND t.transaction_type = 'DEPOSIT_APPROVAL'
      AND t.status = 'COMPLETE'
      AND EXISTS (
          SELECT 1
          FROM public.transactions d
          WHERE d.escrow_agreement_id = a.id
            AND d.transaction_type = 'DEPOSIT_PAYMENT'
            AND d.created_at >= t.created_at
      )
    ORDER BY t.created_at DESC
    LIMIT 1
);
