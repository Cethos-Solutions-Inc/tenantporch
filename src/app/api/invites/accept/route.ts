import { fileSignedPdfs } from "@/lib/pdf-signing/service";
import { createAdminClient } from "@/lib/supabase/admin";
import { NextRequest, NextResponse } from "next/server";
import { createNotification } from "@/lib/notifications";
import { createTenantAccount } from "@/lib/tenant-accounts";

export async function POST(req: NextRequest) {
  try {
    const adminSupabase = createAdminClient();
    const { token, password } = await req.json();

    if (!token || !password) {
      return NextResponse.json(
        { error: "Missing token or password" },
        { status: 400 }
      );
    }

    if (password.length < 8) {
      return NextResponse.json(
        { error: "Password must be at least 8 characters" },
        { status: 400 }
      );
    }

    // Look up the invite
    const { data: invite, error: inviteError } = await adminSupabase
      .from("rp_tenant_invites")
      .select("id, email, first_name, last_name, phone, property_id, lease_id, landlord_id, role, status, expires_at")
      .eq("token", token)
      .single();

    if (inviteError || !invite) {
      return NextResponse.json(
        { error: "Invalid invitation link" },
        { status: 404 }
      );
    }

    if (invite.status !== "pending") {
      return NextResponse.json(
        { error: "This invitation has already been used" },
        { status: 400 }
      );
    }

    if (new Date(invite.expires_at) < new Date()) {
      return NextResponse.json(
        { error: "This invitation has expired" },
        { status: 400 }
      );
    }

    // Check if user already exists
    const { data: existingRpUser } = await adminSupabase
      .from("rp_users")
      .select("id")
      .eq("email", invite.email)
      .maybeSingle();

    let tenantUserId: string;

    if (existingRpUser) {
      tenantUserId = existingRpUser.id;
    } else {
      // The tenant chose this password, so they don't have to change it
      const account = await createTenantAccount(adminSupabase, {
        email: invite.email,
        password,
        firstName: invite.first_name,
        lastName: invite.last_name,
        phone: invite.phone || null,
        mustChangePassword: false,
      });

      if (account.error !== undefined) {
        return NextResponse.json(
          { error: `Failed to create account: ${account.error}` },
          { status: 500 }
        );
      }

      tenantUserId = account.id;
    }

    // Link tenant to lease
    const { error: leaseTenantError } = await adminSupabase
      .from("rp_lease_tenants")
      .insert({
        user_id: tenantUserId,
        lease_id: invite.lease_id,
        role: invite.role || "tenant",
      });

    if (leaseTenantError) {
      console.error("Failed to link tenant to lease:", leaseTenantError);
      // Don't fail entirely — account was created
    } else {
      await fileSignedPdfs(invite.landlord_id);
    }

    // Mark invite as accepted
    await adminSupabase
      .from("rp_tenant_invites")
      .update({
        status: "accepted",
        accepted_at: new Date().toISOString(),
      })
      .eq("id", invite.id);

    // Create welcome notification
    await createNotification({
      userId: tenantUserId,
      type: "general",
      title: "Welcome to TenantPorch",
      body: "Your tenant portal is ready. Explore your dashboard to view your lease, payments, and more.",
      actionUrl: "/tenant/dashboard",
    });

    // Notify landlord
    await createNotification({
      userId: invite.landlord_id,
      type: "general",
      title: "Invitation Accepted",
      body: `${invite.first_name} ${invite.last_name} has accepted your invitation and joined the tenant portal.`,
      actionUrl: "/admin/tenants",
    });

    return NextResponse.json({ success: true });
  } catch (err) {
    console.error("Invite accept error:", err);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 }
    );
  }
}
