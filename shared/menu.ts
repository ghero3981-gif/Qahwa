export const MENU = [
  { title: 'الشاي', items: [['tea_reeha', 'شاي ع الريحة'], ['tea_barra', 'شاي سكر بره'], ['tea_mazbout', 'شاي مظبوط'], ['tea_ziada', 'شاي سكر زيادة']] },
  { title: 'القهوة', items: [['coffee_mano', 'قهوة مانو'], ['coffee_skito', 'قهوة سكيتو'], ['coffee_ziada', 'قهوة زيادة'], ['coffee_caramel', 'قهوة كراميل']] },
  { title: 'مشروبات أخرى', items: [['coffee_mix', 'كوفي مكس']] },
] as const;
export const DRINKS: Record<string, string> = Object.fromEntries(MENU.flatMap((g) => g.items.map(([id, name]) => [id, name])));
export const WAITER_LINE = 'أجبلكوا إيه يا رجالة؟';

/** Waiter walk-in / walk-out time and the time spent setting down or picking up cups (ms). */
export const WALK_MS = 5000;
export const HANDLE_MS = 4000;
