"use client";

import dynamic from "next/dynamic";

const load = () => import("./assignment-details");

const LazyAssignmentDetails = dynamic(load, { ssr: false });

export function preloadAssignmentDetails() {
  void load().catch(() => {});
}

export default LazyAssignmentDetails;
