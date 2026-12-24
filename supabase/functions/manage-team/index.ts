// supabase/functions/manage-team/index.ts
// Server-side employee provisioning & team management for JKR Billing.
// Uses SUPABASE_SERVICE_ROLE_KEY only on the server; verifies caller JWT + admin role.

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  });
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }
  if (req.method !== 'POST') {
    return json({ error: 'Method not allowed' }, 405);
  }

  try {
    const supabaseUrl = Deno.env.get('SUPABASE_URL');
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
    if (!supabaseUrl || !serviceRoleKey) {
      return json({ error: 'Server configuration error' }, 500);
    }

    const authHeader = req.headers.get('Authorization') || '';
    const token = authHeader.replace(/^Bearer\s+/i, '').trim();
    if (!token) {
      return json({ error: 'Missing authorization token' }, 401);
    }

    const admin = createClient(supabaseUrl, serviceRoleKey, {
      auth: { autoRefreshToken: false, persistSession: false },
    });

    // 1. Verify caller identity from JWT
    const {
      data: { user: caller },
      error: authErr,
    } = await admin.auth.getUser(token);
    if (authErr || !caller) {
      return json({ error: 'Invalid or expired session' }, 401);
    }

    // 2. Verify caller is an admin in business_members
    const { data: callerMembership, error: memberErr } = await admin
      .from('business_members')
      .select('id, business_id, role')
      .eq('user_id', caller.id)
      .eq('role', 'admin')
      .limit(1)
      .maybeSingle();

    if (memberErr) {
      return json({ error: memberErr.message }, 500);
    }
    if (!callerMembership) {
      return json({ error: 'Forbidden: administrator access required' }, 403);
    }

    const businessId = callerMembership.business_id;
    const payload = await req.json().catch(() => ({}));
    const action = String(payload?.action || '').trim();

    if (action === 'list') {
      const { data: members, error } = await admin
        .from('business_members')
        .select('id, user_id, email, role, created_at')
        .eq('business_id', businessId)
        .order('created_at', { ascending: true });
      if (error) return json({ error: error.message }, 500);
      return json({ members: members || [] });
    }

    if (action === 'invite') {
      const email = String(payload?.email || '').trim().toLowerCase();
      const role = String(payload?.role || 'employee').trim().toLowerCase();
      const redirectTo = typeof payload?.redirectTo === 'string' ? payload.redirectTo : undefined;

      if (!isValidEmail(email)) {
        return json({ error: 'Enter a valid email address' }, 400);
      }
      if (role !== 'employee' && role !== 'admin') {
        return json({ error: 'Invalid role. Must be employee or admin.' }, 400);
      }

      // Check duplicate membership in this business
      const { data: existingMember } = await admin
        .from('business_members')
        .select('id, email, role')
        .eq('business_id', businessId)
        .ilike('email', email)
        .maybeSingle();

      if (existingMember) {
        return json(
          { error: `${email} is already a ${existingMember.role} in this business.` },
          409
        );
      }

      // Invite user via email so they choose their own password
      let targetUserId: string | null = null;
      let createdNewAuthUser = false;

      const { data: inviteData, error: inviteErr } = await admin.auth.admin.inviteUserByEmail(
        email,
        redirectTo ? { redirectTo } : undefined
      );

      if (inviteErr) {
        // If user already exists in auth.users, attach them if they are not already a member
        const msg = inviteErr.message || '';
        if (/already|exists|registered/i.test(msg)) {
          let page = 1;
          while (!targetUserId) {
            const { data: listData, error: listErr } = await admin.auth.admin.listUsers({
              page,
              perPage: 200,
            });
            if (listErr) return json({ error: listErr.message }, 500);
            const found = (listData?.users || []).find(
              (u) => (u.email || '').toLowerCase() === email
            );
            if (found) {
              targetUserId = found.id;
              break;
            }
            if (!listData?.users || listData.users.length < 200) break;
            page++;
          }
          if (!targetUserId) {
            return json({ error: inviteErr.message }, 400);
          }
        } else {
          return json({ error: inviteErr.message }, 400);
        }
      } else if (inviteData?.user?.id) {
        targetUserId = inviteData.user.id;
        createdNewAuthUser = true;
      }

      if (!targetUserId) {
        return json({ error: 'Could not resolve user account' }, 500);
      }

      const { data: inserted, error: insertErr } = await admin
        .from('business_members')
        .insert({
          business_id: businessId,
          user_id: targetUserId,
          email,
          role,
          invited_by: caller.id,
        })
        .select('id, user_id, email, role, created_at')
        .single();

      if (insertErr) {
        // Roll back newly created Auth user so no orphan Auth user exists without membership
        if (createdNewAuthUser) {
          await admin.auth.admin.deleteUser(targetUserId).catch(() => {});
        }
        return json({ error: insertErr.message }, 400);
      }

      return json({
        member: inserted,
        invitedByEmail: createdNewAuthUser,
        message: createdNewAuthUser
          ? `Invitation email sent to ${email}. They can set their password from the email link and sign in.`
          : `Existing account ${email} was granted ${role} access to this business.`,
      });
    }

    if (action === 'revoke') {
      const memberId = String(payload?.memberId || '').trim();
      if (!memberId) {
        return json({ error: 'memberId is required' }, 400);
      }

      const { data: target, error: targetErr } = await admin
        .from('business_members')
        .select('id, user_id, email, role')
        .eq('id', memberId)
        .eq('business_id', businessId)
        .maybeSingle();

      if (targetErr) return json({ error: targetErr.message }, 500);
      if (!target) return json({ error: 'Member not found' }, 404);

      if (target.user_id === caller.id) {
        return json({ error: 'You cannot revoke your own administrator access.' }, 400);
      }

      const { error: delErr } = await admin
        .from('business_members')
        .delete()
        .eq('id', memberId)
        .eq('business_id', businessId);

      if (delErr) return json({ error: delErr.message }, 500);

      return json({
        revoked: true,
        message: `Removed ${target.email || 'employee'} from this business. Their access to JKR Billing data is revoked immediately (their Auth login remains in Supabase Auth unless deleted there).`,
      });
    }

    return json({ error: `Unsupported action: ${action}` }, 400);
  } catch (err) {
    return json({ error: err instanceof Error ? err.message : 'Unexpected server error' }, 500);
  }
});
