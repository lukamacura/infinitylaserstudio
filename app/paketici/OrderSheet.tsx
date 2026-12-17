"use client";

import { useEffect, useState } from "react";
import dynamic from "next/dynamic";
import { ORDER_EVENT } from "./order";
import type { GiftCatalog } from "@/lib/paketici";

// The steps load on the first tap (warmed in the background before that).
const GiftFlow = dynamic(() => import("./GiftFlow"), { ssr: false });

/**
 * The order sheet, once per page, opened by every "Izaberi paketić" button
 * (`openOrder`, order.ts). It sits at the top of the page, outside the
 * landing's centred, animated columns: a transformed ancestor would trap the
 * fixed sheet, and a centred one would centre the form's labels.
 */
export default function OrderSheet({ catalog }: { catalog: GiftCatalog }) {
  const [open, setOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    const onOpen = () => setOpen(true);
    window.addEventListener(ORDER_EVENT, onOpen);

    // Warm the steps' code once the page has settled, so the first tap opens at once.
    let idle: number | undefined;
    const warm = () => { void import("./GiftFlow"); };
    const t = setTimeout(() => {
      if ("requestIdleCallback" in window) idle = window.requestIdleCallback(warm, { timeout: 3000 });
      else warm();
    }, 2500);
    return () => {
      window.removeEventListener(ORDER_EVENT, onOpen);
      clearTimeout(t);
      if (idle !== undefined) window.cancelIdleCallback(idle);
    };
  }, []);

  return mounted ? <GiftFlow open={open} onClose={() => setOpen(false)} catalog={catalog} /> : null;
}
