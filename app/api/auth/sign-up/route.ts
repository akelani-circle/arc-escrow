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

import { NextResponse } from "next/server";
import { rejectCrossSite } from "@/lib/auth/session";
import { encodedRedirect } from "@/lib/flash-redirect";
import { createSupabaseAdminClient } from "@/lib/supabase/admin-client";
import { createSupabaseServerClient } from "@/lib/supabase/server-client";
import { createUserWallet } from "@/lib/utils/create-user-wallet";
import { getErrorMessage } from "@/lib/utils/utils";

export async function POST(req: Request) {
  const denied = rejectCrossSite(req);
  if (denied) return denied;

  const formData = await req.formData();
  const email = formData.get("email")?.toString();
  const password = formData.get("password")?.toString();
  const companyName = formData.get("company-name")?.toString().trim();
  const fullName = formData.get("full-name")?.toString().trim();
  const supabase = await createSupabaseServerClient();
  const origin = req.headers.get("origin");

  if (fullName && (fullName.length < 3 || fullName.length > 255)) {
    return encodedRedirect("error", "/sign-up", "Full name must be between 3 and 255 characters");
  }

  if (companyName && (companyName.length < 3 || companyName.length > 255)) {
    return encodedRedirect("error", "/sign-up", "Company name must be between 3 and 255 characters");
  }

  if (!email || !password) {
    return encodedRedirect("error", "/sign-up", "Email and password are required");
  }

  const { error, data: authData } = await supabase.auth.signUp({
    email,
    password,
    options: {
      emailRedirectTo: `${origin}/auth/callback`,
    },
  });

  if (error) {
    console.error(error.code + " " + error.message);
    return encodedRedirect("error", "/sign-up", error.message);
  }

  const newUser = authData.user;

  if (!newUser) {
    return encodedRedirect("error", "/sign-up", "Could not create your account");
  }

  // Uses the secret key: a new user has no session until they confirm their email.
  const supabaseAdmin = createSupabaseAdminClient();

  try {
    const { data: profileData, error: profileError } = await supabaseAdmin
      .from("profiles")
      .update({
        email,
        full_name: fullName,
        company_name: companyName
      })
      .eq("auth_user_id", newUser.id)
      .select()
      .single();

    if (profileError) {
      console.error("Could not save the new profile:", profileError);
      throw new Error("Could not save your profile");
    }

    await createUserWallet(profileData.id, email);
  } catch (error) {
    // Roll back so the email can be reused instead of stranding a walletless account.
    await supabase.auth.signOut();
    const { error: deleteError } = await supabaseAdmin.auth.admin.deleteUser(newUser.id);

    if (deleteError) {
      console.error("Could not remove the incomplete account:", deleteError);
    }

    return encodedRedirect("error", "/sign-up", getErrorMessage(error));
  }

  return NextResponse.json({ redirectTo: "/dashboard" });
}
