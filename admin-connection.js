/* DAMYATI Admin Connection */
(function () {
  "use strict";

  const URL = "https://lytlefegtvcjgfvfbwnu.supabase.co";
  const KEY = "sb_publishable_sIBXEfGZV73j0kDb27oykw_KsPcD0dk";
  const ADMIN_ID = "a6ec737d-7904-4323-a658-321e4d03cb3b";

  let client = null;
  let user = null;

  function getClient() {
    if (client) return client;

    if (!window.supabase || !window.supabase.createClient) {
      throw new Error("مكتبة Supabase لم تُحمّل. تحقق من اتصال الإنترنت.");
    }

    client = window.supabase.createClient(URL, KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: true
      }
    });

    return client;
  }

  async function init() {
    const db = getClient();
    const { data, error } = await db.auth.getSession();

    if (error) throw error;

    user = data.session && data.session.user;

    if (!user) throw new Error("سجّل الدخول بحساب المدير أولاً.");

    if (user.id !== ADMIN_ID) {
      throw new Error("هذا الحساب غير مصرح له بدخول لوحة المدير العام.");
    }

    const { data: allowed, error: permissionError } = await db
      .from("admin_users")
      .select("user_id")
      .eq("user_id", user.id)
      .maybeSingle();

    if (permissionError) throw permissionError;

    if (!allowed) {
      throw new Error("حسابك غير موجود في قائمة صلاحيات الإدارة.");
    }

    return { userId: user.id, email: user.email || "" };
  }

  async function members() {
    const { data, error } = await getClient().rpc("admin_get_members");

    if (error) throw error;

    return data || [];
  }

  async function list(table, limit = 200) {
    const db = getClient();

    let result = await db
      .from(table)
      .select("*")
      .order("created_at", { ascending: false })
      .limit(limit);

    if (result.error && /created_at|column/i.test(result.error.message)) {
      result = await db.from(table).select("*").limit(limit);
    }

    if (result.error) throw result.error;

    return result.data || [];
  }

  async function insert(table, payload) {
    const { data, error } = await getClient()
      .from(table)
      .insert(payload)
      .select("*")
      .maybeSingle();

    if (error) throw error;

    await log("إضافة سجل", table, data && data.id, payload);

    return data;
  }

  async function update(table, id, payload) {
    const { data, error } = await getClient()
      .from(table)
      .update(payload)
      .eq("id", id)
      .select("*")
      .maybeSingle();

    if (error) throw error;

    if (!data) {
      throw new Error("لم يتم تحديث السجل. تحقق من صلاحيات قاعدة البيانات.");
    }

    await log("تعديل سجل", table, id, payload);

    return data;
  }

  async function remove(table, id) {
    const { error } = await getClient()
      .from(table)
      .delete()
      .eq("id", id);

    if (error) throw error;

    await log("حذف سجل", table, id, {});
  }

  // حذف حساب عضو من Supabase Auth عبر Edge Function
  async function deleteUser(userId) {
    if (!userId || typeof userId !== "string") {
      throw new Error("معرّف الحساب غير صالح.");
    }

    if (userId === ADMIN_ID) {
      throw new Error("لا يمكن حذف حساب المدير العام.");
    }

    const db = getClient();

    const { data: sessionData, error: sessionError } =
      await db.auth.getSession();

    if (sessionError) throw sessionError;

    if (
      !sessionData.session ||
      sessionData.session.user.id !== ADMIN_ID
    ) {
      throw new Error("انتهت جلسة المدير أو لا توجد صلاحية للحذف. سجّل الدخول من جديد.");
    }

    const { data, error } = await db.functions.invoke(
      "admin-delete-user",
      {
        body: { user_id: userId }
      }
    );

    if (error) {
      throw new Error(error.message || "تعذر تنفيذ حذف الحساب.");
    }

    if (!data || data.success !== true) {
      throw new Error(
        (data && data.error) || "لم يؤكد الخادم حذف الحساب."
      );
    }

    await log("حذف حساب عضو", "auth.users", userId, {
      success: true
    });

    return data;
  }

  async function uploadAd(file, type) {
    if (!file) return null;

    const allowed = type === "video"
      ? ["video/mp4", "video/webm"]
      : ["image/jpeg", "image/png", "image/webp"];

    if (!allowed.includes(file.type)) {
      throw new Error("نوع الملف غير مسموح.");
    }

    if (file.size > 100 * 1024 * 1024) {
      throw new Error("الحد الأقصى لحجم الملف 100 ميجابايت.");
    }

    const ext = (file.name.split(".").pop() ||
      (type === "video" ? "mp4" : "jpg"))
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");

    const path = Date.now() + "-" +
      Math.random().toString(36).slice(2, 10) + "." + ext;

    const { error } = await getClient()
      .storage
      .from("platform-ads")
      .upload(path, file, {
        cacheControl: "3600",
        upsert: false,
        contentType: file.type
      });

    if (error) throw error;

    return getClient()
      .storage
      .from("platform-ads")
      .getPublicUrl(path).data.publicUrl;
  }

  async function log(action, table, id, details) {
    try {
      await getClient()
        .from("admin_activity_logs")
        .insert({
          admin_id: user ? user.id : ADMIN_ID,
          action: action,
          target_table: table || null,
          target_id: id == null ? null : String(id),
          details: JSON.stringify(details || {})
        });
    } catch (_) {
      // Logging must not block the primary admin action.
    }
  }

  async function logout() {
    const { error } = await getClient().auth.signOut();

    if (error) throw error;

    location.href = "login.html";
  }

  window.DAMYATI_ADMIN = {
    init,
    members,
    list,
    insert,
    update,
    remove,
    deleteUser,
    uploadAd,
    log,
    logout,
    getClient
  };

})();