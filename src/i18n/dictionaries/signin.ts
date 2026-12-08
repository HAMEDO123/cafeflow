import { defineDictionary } from "../define";

/** Staff sign-in (waiter, POS, stock): pick the branch, then type your name and PIN. */
export const signinDict = defineDictionary({
  ar: {
    pickBranch: "اختار الفرع",
    pickBranchHint: "بأي فرع بتشتغل اليوم؟",
    lastUsed: "آخر مرة",
    kitchen: "مخبز",
    noBranches: "ما في فروع مفعّلة. أضفها من لوحة التحكم.",
    signIn: "تسجيل الدخول",
    signInHint: "اكتب اسمك والرقم السري",
    signInHintNoPin: "اكتب اسمك وادخل",
    enter: "دخول",
    nameLabel: "الاسم",
    namePlaceholder: "اسمك",
    nameFirst: "اكتب اسمك أول",
    changeBranch: "تغيير الفرع",
  },
  en: {
    pickBranch: "Pick the branch",
    pickBranchHint: "Which branch are you working at today?",
    lastUsed: "Last time",
    kitchen: "Bakery",
    noBranches: "No active branches. Add them in the admin.",
    signIn: "Sign in",
    signInHint: "Type your name and PIN",
    signInHintNoPin: "Type your name and sign in",
    enter: "Sign in",
    nameLabel: "Name",
    namePlaceholder: "Your name",
    nameFirst: "Type your name first",
    changeBranch: "Change branch",
  },
});
