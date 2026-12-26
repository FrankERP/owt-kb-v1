"use client";
import dynamic from "next/dynamic";
export const Shots = dynamic(() => import("./Shots").then((m) => m.Shots), { ssr: false });
