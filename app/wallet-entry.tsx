"use client";
import dynamic from "next/dynamic";
export default dynamic(() => import("./privy-wallets"), {
  ssr: false,
  loading: () => <p role="status">Opening Privy…</p>,
});
