"use server";

import { fileSignedPdfs } from "@/lib/pdf-signing/service";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendWelcomeEmail, sendInviteEmail } from "@/lib/email";
import { revalidatePath } from "next/cache";
import { createNotification } from "@/lib/notifications";
import { createTenantAccount } from "@/lib/tenant-accounts";

function generateTempPassword(): string {
  const chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const symbols = "!@#$%";
  let password = "Tp";
  for (let i = 0; i < 8; i++) {
    password += chars[Math.floor(Math.random() * chars.length)];
  }
  password += symbols[Math.floor(Math.random() * symbols.length)];
  password += chars[Math.floor(Math.random() * chars.length)];
  return password;
}

export async function inviteTenant(data: {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  propertyId: string;
  leaseId: string;
  role: string;
  /** false: create the account but email the tenant nothing. */
  sendLogin?: boolean;
}) {
  try {
    const supabase = await createClient();
    const adminSupabase = createAdminClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    // Look up landlord rp_users record
    const { data: rpUser, error: rpUserError } = await supabase
      .from("rp_users")
      .select("id, first_name, last_name")
      .eq("auth_id", user.id)
      .single();

    if (rpUserError || !rpUser) {
      return { success: false, error: "User profile not found" };
    }

    // Verify landlord owns the property
    const { data: property, error: propertyError } = await supabase
      .from("rp_properties")
      .select("id, landlord_id, address_line1, city")
      .eq("id", data.propertyId)
      .single();

    if (propertyError || !property) {
      return { success: false, error: "Property not found" };
    }

    if (property.landlord_id !== rpUser.id) {
      return { success: false, error: "You do not own this property" };
    }

    // Verify landlord owns the lease
    const { data: lease, error: leaseError } = await supabase
      .from("rp_leases")
      .select("id, property_id")
      .eq("id", data.leaseId)
      .single();

    if (leaseError || !lease) {
      return { success: false, error: "Lease not found" };
    }

    if (lease.property_id !== data.propertyId) {
      return { success: false, error: "Lease does not belong to this property" };
    }

    // Check if an rp_users record already exists for this email
    const { data: existingRpUser } = await adminSupabase
      .from("rp_users")
      .select("id")
      .eq("email", data.email)
      .maybeSingle();

    let tenantUserId: string;

    if (existingRpUser) {
      // User already exists — just link to lease
      tenantUserId = existingRpUser.id;
    } else {
      // Generate temporary password
      const tempPassword = generateTempPassword();

      const account = await createTenantAccount(adminSupabase, {
        email: data.email,
        password: tempPassword,
        firstName: data.firstName,
        lastName: data.lastName,
        phone: data.phone || null,
        mustChangePassword: true,
      });

      if (account.error !== undefined) {
        return { success: false, error: `Failed to create account: ${account.error}` };
      }

      tenantUserId = account.id;

      // Send welcome email with credentials
      const landlordName = `${rpUser.first_name ?? ""} ${rpUser.last_name ?? ""}`.trim() || "Your landlord";
      const propertyAddress = `${property.address_line1}, ${property.city}`;

      if (data.sendLogin !== false) {
        try {
          await sendWelcomeEmail({
            to: data.email,
            firstName: data.firstName,
            landlordName,
            propertyAddress,
            tempPassword,
          });
        } catch (emailErr) {
          console.error("Failed to send welcome email:", emailErr);
          // Don't fail the whole operation if email fails
        }
      }

      // Create welcome notification
      await createNotification({
        userId: tenantUserId,
        type: "general",
        title: "Welcome to TenantPorch",
        body: `Your landlord ${landlordName} has set up your tenant portal for ${propertyAddress}. Please change your password after logging in.`,
        actionUrl: "/tenant/dashboard",
      });
    }

    // Insert into rp_lease_tenants
    const { error: leaseTenantError } = await adminSupabase
      .from("rp_lease_tenants")
      .insert({
        user_id: tenantUserId,
        lease_id: data.leaseId,
        role: data.role || "tenant",
      });

    if (leaseTenantError) {
      return { success: false, error: `Failed to link tenant to lease: ${leaseTenantError.message}` };
    }

    await fileSignedPdfs(rpUser.id);

    revalidatePath("/admin/tenants");
    revalidatePath(`/admin/properties/${data.propertyId}`);
    revalidatePath("/admin/dashboard");

    return {
      success: true,
      tenantUserId,
      inviteStatus: existingRpUser ? "existing_user_linked" : "account_created",
    };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

export async function sendTenantInvite(data: {
  email: string;
  firstName: string;
  lastName: string;
  phone: string;
  propertyId: string;
  leaseId: string;
  role: string;
}) {
  try {
    const supabase = await createClient();

    const {
      data: { user },
      error: authError,
    } = await supabase.auth.getUser();

    if (authError || !user) {
      return { success: false, error: "Not authenticated" };
    }

    const { data: rpUser, error: rpUserError } = await supabase
      .from("rp_users")
      .select("id, first_name, last_name")
      .eq("auth_id", user.id)
      .single();

    if (rpUserError || !rpUser) {
      return { success: false, error: "User profile not found" };
    }

    // Verify landlord owns the property
    const { data: property, error: propertyError } = await supabase
      .from("rp_properties")
      .select("id, landlord_id, address_line1, city")
      .eq("id", data.propertyId)
      .single();

    if (propertyError || !property) {
      return { success: false, error: "Property not found" };
    }

    if (property.landlord_id !== rpUser.id) {
      return { success: false, error: "You do not own this property" };
    }

    // Verify lease belongs to property
    const { data: lease, error: leaseError } = await supabase
      .from("rp_leases")
      .select("id, property_id")
      .eq("id", data.leaseId)
      .single();

    if (leaseError || !lease) {
      return { success: false, error: "Lease not found" };
    }

    if (lease.property_id !== data.propertyId) {
      return { success: false, error: "Lease does not belong to this property" };
    }

    // Check if already has a pending invite
    const { data: existingInvite } = await supabase
      .from("rp_tenant_invites")
      .select("id")
      .eq("email", data.email)
      .eq("lease_id", data.leaseId)
      .eq("status", "pending")
      .maybeSingle();

    if (existingInvite) {
      return { success: false, error: "An invite has already been sent to this email for this lease." };
    }

    // Create invite record
    const { data: invite, error: inviteError } = await supabase
      .from("rp_tenant_invites")
      .insert({
        email: data.email,
        first_name: data.firstName,
        last_name: data.lastName,
        phone: data.phone || null,
        property_id: data.propertyId,
        lease_id: data.leaseId,
        landlord_id: rpUser.id,
        role: data.role || "tenant",
      })
      .select("token")
      .single();

    if (inviteError || !invite) {
      return { success: false, error: "Failed to create invitation" };
    }

    // Send invite email
    const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://tenantporch.com";
    const inviteUrl = `${appUrl}/join/${invite.token}`;
    const landlordName = `${rpUser.first_name ?? ""} ${rpUser.last_name ?? ""}`.trim() || "Your landlord";
    const propertyAddress = `${property.address_line1}, ${property.city}`;

    try {
      await sendInviteEmail({
        to: data.email,
        firstName: data.firstName,
        landlordName,
        propertyAddress,
        inviteUrl,
      });
    } catch (emailErr) {
      console.error("Failed to send invite email:", emailErr);
    }

    revalidatePath("/admin/tenants");

    return { success: true, inviteStatus: "invite_sent" as const };
  } catch (error) {
    return {
      success: false,
      error: error instanceof Error ? error.message : "An unexpected error occurred",
    };
  }
}

/**
 * Emails a tenant a new temporary password, for accounts that were created
 * without an email or whose first email was lost. Refused once the tenant has
 * chosen their own password.
 */
export async function sendTenantLogin(tenantUserId: string) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { success: false, error: "Not authenticated" };

  const { data: landlord } = await supabase
    .from("rp_users")
    .select("id, first_name, last_name")
    .eq("auth_id", user.id)
    .single();
  if (!landlord) return { success: false, error: "User profile not found" };

  const admin = createAdminClient();
  const { data: link } = await admin
    .from("rp_lease_tenants")
    .select(
      "rp_users!inner(auth_id, first_name, email, must_change_password), rp_leases!inner(status, rp_properties!inner(landlord_id, address_line1, city))"
    )
    .eq("user_id", tenantUserId)
    .eq("rp_leases.status", "active")
    .eq("rp_leases.rp_properties.landlord_id", landlord.id)
    .limit(1)
    .maybeSingle();
  if (!link) return { success: false, error: "This tenant isn't on one of your active leases" };

  const tenant = link.rp_users as unknown as {
    auth_id: string | null;
    first_name: string;
    email: string;
    must_change_password: boolean | null;
  };
  const property = (
    link.rp_leases as unknown as { rp_properties: { address_line1: string; city: string } }
  ).rp_properties;
  if (!tenant.auth_id || !tenant.must_change_password) {
    return { success: false, error: "This tenant already set a password. They can use Forgot password." };
  }

  const tempPassword = generateTempPassword();
  const { error: passwordError } = await admin.auth.admin.updateUserById(tenant.auth_id, {
    password: tempPassword,
  });
  if (passwordError) return { success: false, error: passwordError.message };

  const { error: emailError } = await sendWelcomeEmail({
    to: tenant.email,
    firstName: tenant.first_name,
    landlordName:
      `${landlord.first_name ?? ""} ${landlord.last_name ?? ""}`.trim() || "Your landlord",
    propertyAddress: `${property.address_line1}, ${property.city}`,
    tempPassword,
  });
  if (emailError) return { success: false, error: `The email wasn't sent: ${emailError.message}` };
  return { success: true };
}
