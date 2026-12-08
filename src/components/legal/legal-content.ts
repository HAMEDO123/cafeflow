import type { BusinessInfo } from "@/server/settings";

/**
 * The site's legal pages (terms, privacy, refund & cancellation, contact), in Arabic and English.
 * Payment companies (MEPS, HyperPay, the banks) check for these before turning on card payments.
 * The café's own details come from Settings → Business details; the wording is a starting point
 * the owner (or their accountant / lawyer) should read and adjust.
 */
export const LEGAL_DOCS = ["terms", "privacy", "refund", "contact"] as const;
export type LegalDoc = (typeof LEGAL_DOCS)[number];
export type LegalLocale = "ar" | "en";

export type LegalSection = { title: string; body: string[] };
export type LegalPage = { title: string; intro: string; sections: LegalSection[] };

export const LEGAL_TITLES: Record<LegalDoc, Record<LegalLocale, string>> = {
  terms: { ar: "الشروط والأحكام", en: "Terms & Conditions" },
  privacy: { ar: "سياسة الخصوصية", en: "Privacy Policy" },
  refund: { ar: "سياسة الاسترجاع والإلغاء", en: "Refund & Cancellation Policy" },
  contact: { ar: "تواصل معنا", en: "Contact Us" },
};

const BRAND = "CafeFlow";

/** The business lines that are filled in, for the contact block. */
export function businessLines(b: BusinessInfo, l: LegalLocale): Array<{ label: string; value: string; href?: string; ltr?: boolean }> {
  const ar = l === "ar";
  const lines: Array<{ label: string; value: string; href?: string; ltr?: boolean }> = [];
  const name = (ar ? b.legalName.ar : b.legalName.en) || b.legalName.ar || b.legalName.en;
  const address = (ar ? b.address.ar : b.address.en) || b.address.ar || b.address.en;
  if (name) lines.push({ label: ar ? "الاسم الرسمي" : "Legal name", value: name });
  if (b.registration) lines.push({ label: ar ? "رقم السجل التجاري" : "Commercial registration", value: b.registration, ltr: true });
  if (b.taxNumber) lines.push({ label: ar ? "الرقم الضريبي" : "Tax number", value: b.taxNumber, ltr: true });
  if (address) lines.push({ label: ar ? "العنوان" : "Address", value: address });
  if (b.phone) lines.push({ label: ar ? "التلفون" : "Phone", value: b.phone, href: `tel:${b.phone.replace(/\s+/g, "")}`, ltr: true });
  if (b.email) lines.push({ label: ar ? "الإيميل" : "Email", value: b.email, href: `mailto:${b.email}`, ltr: true });
  return lines;
}

export function legalPage(doc: LegalDoc, l: LegalLocale, b: BusinessInfo, whatsapp: string): LegalPage {
  const ar = l === "ar";
  const who = (ar ? b.legalName.ar : b.legalName.en) || b.legalName.ar || b.legalName.en || BRAND;
  const reach = [b.email, b.phone || whatsapp].filter(Boolean).join(ar ? " أو " : " or ");
  const reachLine = reach ? (ar ? `للتواصل: ${reach}.` : `Contact: ${reach}.`) : "";
  const title = LEGAL_TITLES[doc][l];

  if (doc === "terms") {
    return ar
      ? {
          title,
          intro: `هاي الشروط بتنظّم استعمالك لموقع ${BRAND} ومنيو الطلب والدفع الإلكتروني، اللي بتشغّله ${who} ("نحن"). باستعمالك للموقع إنت موافق عليها.`,
          sections: [
            { title: "التاجر وبلد الإقامة", body: [`التاجر هو ${who}، وبلد إقامته المملكة الأردنية الهاشمية. كل العمليات بتتم بالأردن.`] },
            { title: "الطلبات والأسعار", body: ["الأسعار بالدينار الأردني (JOD) وشاملة ضريبة المبيعات، إلا إذا انكتب غير هيك.", "الطلب بيتأكد لما يقبله الموظف. ممكن نرفض أو نلغي طلب إذا الصنف خلص أو في خطأ واضح بالسعر، وإذا كان مدفوع بنرجّع المبلغ كامل."] },
            { title: "الدفع", body: ["بنقبل الدفع نقداً وبالبطاقة (Visa وMastercard) عند الكاشير، وبالبطاقة من التلفون عن طريق شركة دفع مرخّصة.", "الدفع الإلكتروني بيتم بصفحة شركة الدفع نفسها وبحماية 3-D Secure. ما بنشوف ولا بنخزّن رقم بطاقتك أو رمزها.", "المبلغ اللي بينسحب هو نفسه اللي بيظهرلك قبل الدفع، بالدينار الأردني. ممكن البنك اللي أصدر بطاقتك ياخد رسوم تحويل عملة إذا بطاقتك بعملة ثانية."] },
            { title: "الإكرامية", body: ["الإكرامية اختيارية تماماً، وبتروح لفريق العمل."] },
            { title: "الاسترجاع والإلغاء", body: ["حسب سياسة الاسترجاع والإلغاء المنشورة على الموقع."] },
            { title: "الدول الخاضعة للعقوبات", body: ["ما بنتعامل ولا بنقدّم خدمات لأي جهة أو دولة خاضعة لعقوبات مكتب مراقبة الأصول الأجنبية (OFAC) أو عقوبات الأمم المتحدة، بما يتوافق مع قوانين المملكة الأردنية الهاشمية."] },
            { title: "القاصرين", body: ["الدفع الإلكتروني متاح لحاملي البطاقات اللي عمرهم 18 سنة أو أكثر، أو بموافقة وليّ الأمر."] },
            { title: "صاحب البطاقة", body: ["صاحب البطاقة مسؤول عن الحفاظ على نسخة من سجلات معاملاته وعن الالتزام بهاي الشروط."] },
            { title: "تعديل الشروط", body: ["ممكن نعدّل هاي الشروط من وقت لوقت، والنسخة المنشورة على الموقع هي المعتمدة."] },
            { title: "القانون المطبّق", body: ["هاي الشروط بتخضع لقوانين المملكة الأردنية الهاشمية، وأي خلاف بيكون من اختصاص المحاكم الأردنية.", reachLine].filter(Boolean) },
          ],
        }
      : {
          title,
          intro: `These terms govern your use of the ${BRAND} website, ordering menu and online payments, operated by ${who} ("we"). By using the site you agree to them.`,
          sections: [
            { title: "Merchant and country of domicile", body: [`The merchant is ${who}, domiciled in the Hashemite Kingdom of Jordan. All transactions take place in Jordan.`] },
            { title: "Orders and prices", body: ["Prices are in Jordanian Dinars (JOD) and include sales tax unless stated otherwise.", "An order is confirmed when our staff accept it. We may decline or cancel an order if an item is unavailable or a price is clearly wrong; anything already paid is refunded in full."] },
            { title: "Payment", body: ["We accept cash and cards (Visa, Mastercard) at the counter, and card payments from your phone through a licensed payment company.", "Online payments are made on the payment company's own page, protected by 3-D Secure. We never see or store your card number or security code.", "The amount charged is the amount shown before you pay, in JOD. Your card issuer may add a currency conversion fee if your card is in another currency."] },
            { title: "Tips", body: ["Tips are entirely optional and go to our team."] },
            { title: "Refunds and cancellations", body: ["As set out in the Refund & Cancellation Policy published on this site."] },
            { title: "Sanctioned countries", body: ["We will not trade with or provide any services to OFAC- or UN-sanctioned countries, entities or persons, in accordance with the laws of the Hashemite Kingdom of Jordan."] },
            { title: "Minors", body: ["Online payments are for cardholders aged 18 or over, or with a parent's or guardian's consent."] },
            { title: "Cardholder responsibility", body: ["The cardholder should keep a copy of their transaction records and is responsible for following these terms."] },
            { title: "Changes", body: ["We may update these terms from time to time; the version published on this site applies."] },
            { title: "Governing law", body: ["These terms are governed by the laws of the Hashemite Kingdom of Jordan, and the Jordanian courts have jurisdiction over any dispute.", reachLine].filter(Boolean) },
          ],
        };
  }

  if (doc === "privacy") {
    return ar
      ? {
          title,
          intro: `${who} بتحترم خصوصيتك. هاي السياسة بتشرح شو بنجمع لما تستعمل المنيو أو تدفع من تلفونك، وليش.`,
          sections: [
            { title: "شو بنجمع", body: ["طلبك (الأصناف والملاحظات ورقم الطاولة) والوقت.", "الاسم اللي بتكتبه على الطلب، إذا كتبته (اختياري).", "تقييمك أو ملاحظتك إذا بعثتها.", "معلومات تقنية ضرورية لتشغيل الموقع، زي كوكيز الجلسة اللي بتربط تلفونك بالطاولة."] },
            { title: "شو ما بنجمع", body: ["معلومات البطاقة: رقمها وتاريخها ورمزها بتنكتب بصفحة شركة الدفع مباشرة، وما بتوصلنا ولا بنخزّنها.", "ما بنبيع معلوماتك لحدا، وما بنستعمل كوكيز إعلانات أو تتبّع."] },
            { title: "ليش بنستعملها", body: ["لتحضير طلبك وتوصيله وتحصيل ثمنه.", "لإصدار الفواتير، وحسب ما بيطلبه القانون والضريبة.", "لتحسين الخدمة من خلال التقييمات."] },
            { title: "مع مين بنشاركها", body: ["شركة الدفع والبنك، بس المعلومات الضرورية لإتمام الدفع.", "الجهات الرسمية إذا طلبها القانون."] },
            { title: "الحماية", body: ["الموقع كله مشفّر (HTTPS)، والدخول للوحة التحكم محمي بكلمات سر وبقفل بعد المحاولات الخاطئة. بنعطي الموظفين الصلاحيات اللي بيحتاجوها لشغلهم بس."] },
            { title: "مدة الاحتفاظ", body: ["بنحتفظ بسجلات الطلبات والمدفوعات المدة اللي بيطلبها القانون المحاسبي والضريبي، وبعدها بتنحذف أو بتتجهّل."] },
            { title: "حقوقك", body: ["بتقدر تطلب نسخة من معلوماتك أو تصحيحها أو حذفها، إلا اللي القانون بيلزمنا نحتفظ فيه.", reachLine].filter(Boolean) },
          ],
        }
      : {
          title,
          intro: `${who} respects your privacy. This policy explains what we collect when you use the menu or pay from your phone, and why.`,
          sections: [
            { title: "What we collect", body: ["Your order (items, notes, table number) and its time.", "The name you type on the order, if you choose to (optional).", "Your rating or feedback, if you send it.", "Technical data needed to run the site, such as the session cookie that links your phone to the table."] },
            { title: "What we don't collect", body: ["Card details: the number, expiry and security code are typed on the payment company's page and never reach or stay with us.", "We don't sell your data, and we use no advertising or tracking cookies."] },
            { title: "Why we use it", body: ["To prepare and serve your order and take payment for it.", "To issue receipts and meet accounting and tax law.", "To improve our service from your ratings."] },
            { title: "Who we share it with", body: ["The payment company and bank, only what is needed to complete a payment.", "Authorities, where the law requires it."] },
            { title: "Security", body: ["The whole site is encrypted (HTTPS); the admin panel is protected by passwords and locks after wrong attempts; staff get only the access their job needs."] },
            { title: "Retention", body: ["Order and payment records are kept as long as accounting and tax law require, then deleted or anonymised."] },
            { title: "Your rights", body: ["You can ask for a copy of your data, or for it to be corrected or deleted, except what the law requires us to keep.", reachLine].filter(Boolean) },
          ],
        };
  }

  if (doc === "refund") {
    return ar
      ? {
          title,
          intro: "بدنا تطلع مبسوط. إذا في مشكلة بطلبك، احكي مع الموظف أو المدير بالفرع أول إشي، بنحلّها فوراً.",
          sections: [
            { title: "إلغاء الطلب", body: ["بتقدر تلغي الطلب أو صنف منه قبل ما نبلّش نحضّره، والمبلغ بيرجعلك كامل.", "بعد ما يبلّش التحضير ما منقدر نلغي، لأنه الأكل والمشروبات بتنحضّر طازة."] },
            { title: "الاسترجاع", body: ["إذا وصلك صنف غلط أو فيه مشكلة بالجودة، بنبدّله أو بنرجّع ثمنه.", "إذا انسحب منك مبلغ زيادة أو مرتين بالغلط، بنرجّع الفرق كامل."] },
            { title: "كيف بيرجع المبلغ", body: ["الدفع النقدي بيرجع نقداً بالفرع.", "الدفع بالبطاقة بيرجع لنفس البطاقة اللي دفعت فيها، وما بنرجّعه نقداً أو لبطاقة ثانية.", "البنك بياخد عادة من 7 لـ 14 يوم عمل لحتى يبيّن المبلغ بكشف حسابك، حسب البنك اللي أصدر بطاقتك."] },
            { title: "التوصيل", body: ["الطلبات من المنيو للأكل بالمحل أو للاستلام من الفرع أو الدرايف ثرو، وما في شحن أو توصيل من خلال هالموقع."] },
            { title: "تواصل معنا", body: ["لأي طلب استرجاع، احكي مع الفرع أو تواصل معنا، وخلّي معك رقم الطلب أو الفاتورة.", reachLine].filter(Boolean) },
          ],
        }
      : {
          title,
          intro: "We want you happy. If anything is wrong with your order, talk to our staff or the branch manager first; we'll fix it on the spot.",
          sections: [
            { title: "Cancelling an order", body: ["You can cancel an order, or an item in it, before we start preparing it, for a full refund.", "Once preparation has started it can't be cancelled, as food and drinks are made fresh."] },
            { title: "Refunds", body: ["If you received the wrong item or there is a quality problem, we replace it or refund it.", "If you were charged too much or twice by mistake, we refund the difference in full."] },
            { title: "How refunds are paid", body: ["Cash payments are refunded in cash at the branch.", "Card payments are refunded to the same card used to pay, never in cash or to another card.", "Banks usually take 7–14 working days to show the refund on your statement, depending on your card issuer."] },
            { title: "Delivery", body: ["Orders from the menu are for dine-in, pickup at the branch or the drive-thru; nothing is shipped or delivered through this site."] },
            { title: "Contact", body: ["For any refund request, speak to the branch or contact us with your order or receipt number.", reachLine].filter(Boolean) },
          ],
        };
  }

  return ar
    ? { title, intro: "يسعدنا نسمع منك. بتقدر تحكي مع أي فرع مباشرة، أو تتواصل مع الإدارة:", sections: [] }
    : { title, intro: "We'd love to hear from you. Speak to any branch directly, or reach the management:", sections: [] };
}
