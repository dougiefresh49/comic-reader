"use client";

import { useEffect, useState } from "react";

// The original /sw.js accepts PREFETCH too, but only downloads media.
// A distinct script URL triggers the upgrade even in an existing profile.
export const READER_WORKER = "/sw.js?reader=2";

export function useServiceWorker() {
  const [worker, setWorker] = useState<ServiceWorker | null>(null);

  useEffect(() => {
    if (!("serviceWorker" in navigator)) return;
    const workers = navigator.serviceWorker;
    const url = new URL(READER_WORKER, location.origin).href;
    const sync = () => {
      const current = workers.controller;
      setWorker(current?.scriptURL === url ? current : null);
    };
    workers.addEventListener("controllerchange", sync);
    sync();
    return () => workers.removeEventListener("controllerchange", sync);
  }, []);

  return worker;
}
