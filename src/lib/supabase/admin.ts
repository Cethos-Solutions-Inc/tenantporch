import { createClient } from "@supabase/supabase-js";

export function createAdminClient() {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    {
      global: {
        // Next.js caches GET requests made while rendering, which would show
        // old data here. `no-store` skips the stored cache, and a signal stops
        // React from reusing an earlier answer within the same render.
        fetch: (input, init) =>
          fetch(input, {
            ...init,
            cache: "no-store",
            signal: init?.signal ?? new AbortController().signal,
          }),
      },
    }
  );
}
