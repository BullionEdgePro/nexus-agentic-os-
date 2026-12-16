/**
 * Arabic screens (16 Dec 2026, like REM's English / العربية switch). A plain
 * module on purpose (see lib/theme.ts): the root layout runs LANG_BOOT inline
 * before first paint, so an Arabic console never flashes left to right.
 *
 * translate() looks a screen's English words up in AR; anything not yet
 * translated stays in English rather than showing a blank. Customer text is
 * never translated: it keeps dir="auto".
 */
export type Lang = "en" | "ar";
export const LANG_KEY = "nexus-lang";

export const LANG_BOOT = `try{if(localStorage.getItem("${LANG_KEY}")==="ar"){document.documentElement.setAttribute("lang","ar");document.documentElement.setAttribute("dir","rtl")}}catch(e){}`;

export const AR: Record<string, string> = {
  // The menu
  Overview: "نظرة عامة",
  Inbox: "صندوق الوارد",
  Chat: "المحادثات",
  "Team chat": "محادثة الفريق",
  "Needs attention": "يحتاج إلى متابعة",
  Tasks: "المهام",
  Calendar: "التقويم",
  Appointments: "المواعيد",
  Workspace: "مساحة العمل",
  Workflow: "سير العمل",
  Leads: "العملاء المحتملون",
  Agreements: "الاتفاقيات",
  "Bayut / dubizzle": "بيوت / دوبيزل",
  "Off-plan": "على الخارطة",
  Desk: "المكتب",
  "Staff work": "عمل الموظفين",
  "Team & rules": "الفريق والقواعد",
  Customers: "العملاء",
  Clients: "الملّاك",
  "My clients": "عملائي",
  "Customer links": "روابط العملاء",
  Campaigns: "الحملات",
  "Bulk messaging": "الرسائل الجماعية",
  Catalogue: "الكتالوج",
  "Agent settings": "إعدادات الوكيل",
  "Agent quality": "جودة الوكيل",
  "Answer rules": "قواعد الرد",
  Knowledge: "المعرفة",
  Forecast: "التوقعات",
  "Business HQ": "مقر الأعمال",
  Channels: "القنوات",
  Connections: "الاتصالات",
  Notifications: "الإشعارات",
  "My settings": "إعداداتي",
  // Menu headings
  Home: "الرئيسية",
  Work: "العمل",
  People: "الأشخاص",
  Grow: "النمو",
  "AI agent": "الوكيل الذكي",
  Insights: "التحليلات",
  Admin: "الإدارة",
  You: "أنت",
  // The shell
  Search: "بحث",
  More: "المزيد",
  Fewer: "أقل",
  "Sign out": "تسجيل الخروج",
  "Shrink sidebar": "تصغير الشريط الجانبي",
  "Expand sidebar": "توسيع الشريط الجانبي",
  "View as staff": "العرض كموظف",
  Sections: "الأقسام",
  // Lead statuses
  "Un-contacted": "لم يتم التواصل",
  Contacted: "تم التواصل",
  Interested: "مهتم",
  "Not interested": "غير مهتم",
  "Call booked": "مكالمة محجوزة",
  "Meeting planned": "اجتماع مخطط",
  "Follow-up done": "تمت المتابعة",
  Negotiating: "قيد التفاوض",
  Qualified: "مؤهل",
  "Booked elsewhere": "حجز في مكان آخر",
  "Sale closed": "تمت الصفقة",
  // Leads
  All: "الكل",
  "New leads first": "العملاء الجدد أولاً",
  "Leads reports": "تقارير العملاء المحتملين",
  "Lead forms": "نماذج العملاء",
  "Search leads by name, phone, email or listing": "ابحث بالاسم أو الهاتف أو البريد أو الإعلان",
  "All sources": "كل المصادر",
  "Forms and website": "النماذج والموقع",
  "All temperatures": "كل الدرجات",
  Hot: "ساخن",
  Warm: "دافئ",
  Cold: "بارد",
  "Take it": "استلمه",
  "Give to": "إسناد إلى",
  "Choose…": "اختر…",
  // Off-plan
  "Launching soon": "إطلاق قريبًا",
  Selling: "متاح للبيع",
  "Sold out": "نفدت الوحدات",
  Completed: "مكتمل",
  "Add a project": "إضافة مشروع",
  "Search by project, developer, area or bedrooms": "ابحث بالمشروع أو المطوّر أو المنطقة أو الغرف",
  "Payment plan": "خطة الدفع",
  "Any plan": "أي خطة",
  "Post-handover plan": "خطة ما بعد التسليم",
  "10% booking or less": "حجز 10% أو أقل",
  "Every area": "كل المناطق",
  "Any handover": "أي موعد تسليم",
  "Budget up to (AED)": "الميزانية حتى (درهم)",
  "Hide sold out": "إخفاء المباع",
  From: "يبدأ من",
  Bedrooms: "غرف النوم",
  Handover: "التسليم",
  "Price on request": "السعر عند الطلب",
  Brochure: "الكتيّب",
  "Send on WhatsApp": "إرسال عبر واتساب",
  Edit: "تعديل",
  Delete: "حذف",
};

export function translate(text: string, lang: Lang): string {
  return lang === "ar" ? (AR[text] ?? text) : text;
}
