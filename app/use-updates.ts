"use client";
import { useEffect, useRef } from "react";
import type { RealtimeChannel } from "@supabase/realtime-js";
export type Feed = { url: string; key: string; topic: string };
// Only an empty invalidation crosses Realtime. We re-read with a Privy access
// token. A forged or duplicate message cannot change the displayed workspace.
export function useUpdates(
  feed: Feed | undefined,
  refresh: () => Promise<void>,
) {
  const channel = useRef<RealtimeChannel | null>(null);
  const url = feed?.url,
    key = feed?.key,
    topic = feed?.topic;
  useEffect(() => {
    if (!url || !topic || !key) return;
    let closed = false,
      dispose: (() => void) | undefined,
      timer: ReturnType<typeof setTimeout> | undefined;
    function invalidated() {
      if (!timer && !closed)
        timer = setTimeout(() => {
          timer = undefined;
          void refresh();
        }, 350);
    }
    void import("@supabase/realtime-js")
      .then(({ RealtimeClient }) => {
        if (closed) return;
        const client = new RealtimeClient(
          url.replace(/^https:/, "wss:") + "/realtime/v1",
          { params: { apikey: key } },
        );
        const current = client.channel("plenum:" + topic);
        current
          .on("broadcast", { event: "refresh" }, invalidated)
          .subscribe((status) => {
            if (closed) return;
            channel.current = status === "SUBSCRIBED" ? current : null;
            if (status === "SUBSCRIBED") invalidated();
          });
        dispose = () => {
          channel.current = null;
          void client.removeChannel(current).finally(() => client.disconnect());
        };
      })
      .catch(() => {
        /* periodic refresh remains available */
      });
    return () => {
      closed = true;
      clearTimeout(timer);
      dispose?.();
    };
  }, [url, key, topic, refresh]);
  return channel;
}
