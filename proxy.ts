import { NextResponse, type NextRequest } from "next/server";
import { auth } from "@/lib/auth/server";

const protectAccount = auth?.middleware({ loginUrl: "/auth/sign-in" });

export default function proxy(request: NextRequest) {
  return protectAccount ? protectAccount(request) : NextResponse.next();
}

export const config = { matcher: ["/account/:path*"] };
