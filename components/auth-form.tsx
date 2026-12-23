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

import type { ComponentProps } from "react";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

type Props = Omit<ComponentProps<"form">, "action"> & {
  endpoint: string;
};

/**
 * A form that posts to one of the /api/auth routes, then goes where the route says.
 * These are not Server Actions because some hosts drop the header those rely on.
 */
export function AuthForm({ endpoint, ...props }: Props) {
  const router = useRouter();

  async function submit(formData: FormData) {
    try {
      const response = await fetch(endpoint, { method: "POST", body: formData });
      const { redirectTo } = await response.json();
      if (!redirectTo) throw new Error(`No redirect from ${endpoint}`);

      router.push(redirectTo);
      // The layout shows the signed-in user and the flash message, so render it again.
      router.refresh();
    } catch (error) {
      console.error("Form submission failed:", error);
      toast.error("Something went wrong. Please try again.");
    }
  }

  return <form action={submit} {...props} />;
}
