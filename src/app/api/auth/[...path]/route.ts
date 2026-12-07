import { NextResponse } from "next/server";
import { auth } from "@/lib/auth/server";

type AuthContext = { params: Promise<{ path: string[] }> };
const unavailable = () => NextResponse.json(
  { error: { code: "AUTH_NOT_CONFIGURED", message: "Add the Neon Auth URL and cookie secret to enable accounts." } },
  { status: 503 },
);

export async function GET(request: Request, context: AuthContext) { return auth ? auth.handler().GET(request, context) : unavailable(); }
export async function POST(request: Request, context: AuthContext) { return auth ? auth.handler().POST(request, context) : unavailable(); }
export async function PUT(request: Request, context: AuthContext) { return auth ? auth.handler().PUT(request, context) : unavailable(); }
export async function PATCH(request: Request, context: AuthContext) { return auth ? auth.handler().PATCH(request, context) : unavailable(); }
export async function DELETE(request: Request, context: AuthContext) { return auth ? auth.handler().DELETE(request, context) : unavailable(); }
