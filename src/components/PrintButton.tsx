"use client";
import { Printer } from "lucide-react";
export function PrintButton() {
  return <button className="btn" style={{ background: "#111", color: "#fff" }} onClick={() => window.print()}><Printer /> Print or save as PDF</button>;
}
