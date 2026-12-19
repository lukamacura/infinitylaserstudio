"use client";

import { useEffect } from "react";
import { rememberAttribution } from "@/lib/attribution";
import { isAdminPath } from "@/lib/adminRoutes";

/** Notes where the visitor first came from (lib/attribution.ts). Renders nothing. */
export default function FirstTouch() {
  useEffect(() => {
    if (!isAdminPath(window.location.pathname)) rememberAttribution();
  }, []);
  return null;
}
