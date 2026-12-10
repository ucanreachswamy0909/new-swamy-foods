import { NextResponse } from "next/server";
import { getOtpProviderCapabilities } from "@/lib/mobile-auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  try {
    const capabilities = await getOtpProviderCapabilities();
    return NextResponse.json(
      {
        ok: true,
        ...capabilities,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch {
    return NextResponse.json(
      {
        ok: true,
        whatsappAvailable: false,
        smsConfigured: false,
        smsLoginAvailable: false,
        smsForgotPasswordAvailable: false,
        preferredLoginChannel: null,
        preferredResetChannel: null,
        smsStatusNotice:
          "OTP delivery status could not be checked right now.",
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  }
}
