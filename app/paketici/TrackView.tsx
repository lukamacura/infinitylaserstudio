"use client";

import { useEffect, useRef } from "react";
import { trackPaketic } from "@/lib/metaPaketic";

/** PaketicView - the landing was opened; once per page load (the ref holds through StrictMode's second run). */
export default function TrackView() {
  const sent = useRef(false);
  useEffect(() => {
    if (sent.current) return;
    sent.current = true;
    trackPaketic("PaketicView");
  }, []);
  return null;
}
