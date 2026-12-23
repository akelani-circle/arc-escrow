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

import { beforeEach, describe, expect, it, vi } from "vitest";
import { queryBuilder, queueTables } from "../helpers/supabase-mock";

const cookieStore = vi.hoisted(() => ({ set: vi.fn() }));
const auth = vi.hoisted(() => ({
  signUp: vi.fn(),
  signInWithPassword: vi.fn(),
  resetPasswordForEmail: vi.fn(),
  updateUser: vi.fn(),
  signOut: vi.fn(),
}));
const admin = vi.hoisted(() => ({ from: vi.fn(), auth: { admin: { deleteUser: vi.fn() } } }));
const createUserWallet = vi.hoisted(() => vi.fn());
vi.mock("next/headers", () => ({ cookies: async () => cookieStore }));
vi.mock("@/lib/supabase/server-client", () => ({ createSupabaseServerClient: async () => ({ auth }) }));
vi.mock("@/lib/supabase/admin-client", () => ({ createSupabaseAdminClient: () => admin }));
vi.mock("@/lib/utils/create-user-wallet", () => ({ createUserWallet }));

import { POST as forgotPassword } from "@/app/api/auth/forgot-password/route";
import { POST as resetPassword } from "@/app/api/auth/reset-password/route";
import { POST as signIn } from "@/app/api/auth/sign-in/route";
import { POST as signOut } from "@/app/api/auth/sign-out/route";
import { POST as signUp } from "@/app/api/auth/sign-up/route";

type Route = (req: Request) => Promise<Response>;
const ORIGIN = "https://abc.preview.studio.arc.io";

const post = (route: Route, fields: Record<string, string> = {}, headers: Record<string, string> = {}) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields)) body.set(name, value);
  return route(
    new Request("http://localhost:3000/api/auth/x", {
      method: "POST",
      body,
      headers: { origin: ORIGIN, ...headers },
    })
  );
};

/** Where the route sends the user, and the message they see there. */
async function outcome(res: Response) {
  const { redirectTo } = await res.json();
  const flash = cookieStore.set.mock.calls.at(-1)?.[1];
  const { type, text } = flash ? JSON.parse(flash) : {};
  return { status: res.status, redirectTo, type, text };
}

beforeEach(() => {
  cookieStore.set.mockReset();
  admin.from.mockReset();
  admin.auth.admin.deleteUser.mockReset().mockResolvedValue({ error: null });
  createUserWallet.mockReset();
  Object.values(auth).forEach((method) => method.mockReset().mockResolvedValue({ error: null }));
});

describe.each<[string, Route]>([
  ["sign-up", signUp],
  ["sign-in", signIn],
  ["forgot-password", forgotPassword],
  ["reset-password", resetPassword],
  ["sign-out", signOut],
])("POST /api/auth/%s", (_name, route) => {
  it.each(["cross-site", "same-site"])("refuses a %s request", async (site) => {
    const res = await post(route, { email: "a@example.com", password: "x" }, { "sec-fetch-site": site });
    expect(res.status).toBe(403);
    Object.values(auth).forEach((method) => expect(method).not.toHaveBeenCalled());
  });
});

describe("signing in and out", () => {
  const credentials = { email: "a@example.com", password: "secret" };

  it("goes to the dashboard", async () => {
    const res = await post(signIn, credentials, { "sec-fetch-site": "same-origin" });
    expect(auth.signInWithPassword).toHaveBeenCalledWith(credentials);
    expect(await outcome(res)).toMatchObject({ status: 200, redirectTo: "/dashboard" });
    expect(cookieStore.set).not.toHaveBeenCalled();
  });

  it("shows why it failed", async () => {
    auth.signInWithPassword.mockResolvedValue({ error: { message: "Invalid login credentials" } });
    expect(await outcome(await post(signIn, credentials))).toEqual({
      status: 400,
      redirectTo: "/sign-in",
      type: "error",
      text: "Invalid login credentials",
    });
  });

  it("signs out", async () => {
    expect(await outcome(await post(signOut))).toMatchObject({ redirectTo: "/sign-in" });
    expect(auth.signOut).toHaveBeenCalled();
  });
});

describe("resetting a password", () => {
  it("links back to the site the visitor is on", async () => {
    const res = await post(forgotPassword, { email: "a@example.com" });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("a@example.com", {
      redirectTo: `${ORIGIN}/auth/callback?next=/dashboard/reset-password`,
    });
    expect(await outcome(res)).toMatchObject({ redirectTo: "/forgot-password", type: "success" });
  });

  it.each([
    [{}, "Password and confirm password are required"],
    [{ password: "one", confirmPassword: "two" }, "Passwords do not match"],
  ])("rejects %j", async (fields, text) => {
    expect(await outcome(await post(resetPassword, fields))).toMatchObject({
      redirectTo: "/dashboard/reset-password",
      type: "error",
      text,
    });
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("saves the new password", async () => {
    const res = await post(resetPassword, { password: "new", confirmPassword: "new" });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "new" });
    expect(await outcome(res)).toMatchObject({ type: "success", text: "Password updated" });
  });
});

describe("signing up", () => {
  const fields = { email: "a@example.com", password: "secret", "full-name": "Alice", "company-name": "" };

  beforeEach(() => {
    auth.signUp.mockResolvedValue({ data: { user: { id: "auth-1" } }, error: null });
    queueTables(admin, { profiles: [queryBuilder({ data: { id: "p-1" } })] });
  });

  it("creates the account and its wallet", async () => {
    const res = await post(signUp, fields);
    expect(auth.signUp).toHaveBeenCalledWith(
      expect.objectContaining({ options: { emailRedirectTo: `${ORIGIN}/auth/callback` } })
    );
    expect(createUserWallet).toHaveBeenCalledWith("p-1", "a@example.com");
    expect(await outcome(res)).toMatchObject({ status: 200, redirectTo: "/dashboard" });
    expect(admin.auth.admin.deleteUser).not.toHaveBeenCalled();
  });

  it("removes the account again when the wallet cannot be created", async () => {
    createUserWallet.mockRejectedValue(new Error("Circle is down"));
    expect(await outcome(await post(signUp, fields))).toMatchObject({
      redirectTo: "/sign-up",
      type: "error",
      text: "Circle is down",
    });
    expect(auth.signOut).toHaveBeenCalled();
    expect(admin.auth.admin.deleteUser).toHaveBeenCalledWith("auth-1");
  });

  it.each([
    [{ ...fields, "full-name": "Al" }, "Full name must be between 3 and 255 characters"],
    [{ ...fields, "company-name": "X" }, "Company name must be between 3 and 255 characters"],
    [{ ...fields, password: "" }, "Email and password are required"],
  ])("rejects invalid input", async (invalid, text) => {
    expect(await outcome(await post(signUp, invalid))).toMatchObject({ redirectTo: "/sign-up", text });
    expect(auth.signUp).not.toHaveBeenCalled();
  });
});
