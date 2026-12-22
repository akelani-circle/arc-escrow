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

import { afterEach, describe, expect, it, vi } from "vitest";

const createBrowserClient = vi.hoisted(() => vi.fn());
vi.mock("@supabase/ssr", () => ({ createBrowserClient }));

import { createClient } from "@supabase/supabase-js";
import { createSupabaseBrowserClient } from "@/lib/supabase/browser-client";
import { authCookieName, browserSupabaseUrl } from "@/lib/supabase/browser-url";
import nextConfig from "@/next.config";

const LOCAL = "http://127.0.0.1:54321";
const HOSTED = "https://abc.supabase.co";
const PREVIEW = "https://abc.preview.studio.arc.io";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe("browserSupabaseUrl", () => {
  it.each(["http://localhost:3000", "http://127.0.0.1:3000", "http://[::1]:3000"])(
    "calls a local Supabase directly from %s",
    (page) => {
      expect(browserSupabaseUrl(LOCAL, new URL(page))).toBe(LOCAL);
    }
  );

  it.each([LOCAL, "http://localhost:54321"])(
    "goes through the app when %s is not reachable from the page",
    (url) => {
      expect(browserSupabaseUrl(url, new URL(`${PREVIEW}/dashboard`))).toBe(
        `${PREVIEW}/supabase-proxy`
      );
    }
  );

  it.each(["http://localhost:3000", PREVIEW])("calls a hosted Supabase directly from %s", (page) => {
    expect(browserSupabaseUrl(HOSTED, new URL(page))).toBe(HOSTED);
  });
});

describe("authCookieName", () => {
  it.each([LOCAL, "http://localhost:54321", HOSTED])("matches supabase-js for %s", (url) => {
    const { storageKey } = createClient(url, "key").auth as unknown as { storageKey: string };
    expect(authCookieName(url)).toBe(storageKey);
  });
});

describe("createSupabaseBrowserClient", () => {
  const create = (supabaseUrl: string, page?: string) => {
    createBrowserClient.mockReset();
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", supabaseUrl);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY", "key");
    if (page) vi.stubGlobal("window", { location: new URL(page) });
    createSupabaseBrowserClient();
    return createBrowserClient.mock.calls[0];
  };

  it.each([
    ["on localhost", LOCAL, "http://localhost:3000"],
    ["with a hosted Supabase", HOSTED, PREVIEW],
    ["during server rendering", LOCAL, undefined],
  ])("calls Supabase directly, with the default cookie, %s", (_name, url, page) => {
    expect(create(url, page)).toEqual([url, "key"]);
  });

  it("keeps the server's cookie name when it goes through the app", () => {
    expect(create(LOCAL, PREVIEW)).toEqual([
      `${PREVIEW}/supabase-proxy`,
      "key",
      { cookieOptions: { name: "sb-127-auth-token" } },
    ]);
  });
});

describe("Supabase rewrites", () => {
  it("forwards only the APIs the browser uses", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", LOCAL);
    expect(await nextConfig.rewrites!()).toEqual([
      {
        source: "/supabase-proxy/:api(auth|rest|realtime|storage)/v1/:path*",
        destination: `${LOCAL}/:api/v1/:path*`,
      },
    ]);
  });

  it.each([HOSTED, "", "your-project-url"])("adds nothing when the URL is %j", async (url) => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", url);
    expect(await nextConfig.rewrites!()).toEqual([]);
  });
});
