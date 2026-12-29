export const MODES = { '1v1': '١ ضد ١', '2v2': '٢ ضد ٢', '1v1v1': '١ ضد ١ ضد ١' } as const;
export const CAFE_NAMES = {
  shams: { name: 'قهوة شمس', hint: 'جنينة بلدي صغيرة وكراسي حمرا' },
  ahmedy: { name: 'الأحمدي', hint: 'مودرن وهادية وترابيزة جوخ كحلي' },
  khediwy: { name: 'الخديوي', hint: 'جنينة واسعة بترابيزات بيضا' },
} as const;
export const LIGHTS = { asri: 'قعدة عصاري', sahranin: 'قعدة سهرانين' } as const;

export const ERRORS: Record<string, string> = {
  no_such_room: 'مفيش روم بالكود ده', room_full: 'الترابيزة كاملة، ادخل اتفرج', match_in_progress: 'اللعب شغال دلوقتي',
  spectators_full: 'أماكن المتفرجين خلصت', no_spectators: 'الروم دي مفيهاش فرجة', waiting_for_players: 'لسه مستنيين اللعيبة',
  host_only: 'صاحب الروم بس اللي يبدأ', not_your_turn: 'مش دورك', illegal_move: 'البلاطة دي مش راكبة هنا',
  you_have_a_move: 'معاك بلاطة تلعب، مينفعش', must_draw: 'اسحب الأول', stale: 'استنى ثانية',
  slow_down: 'براحة شوية', username_taken: 'الاسم ده متاخد', username_short: 'اسم المستخدم ٣ حروف على الأقل',
  password_short: 'الباسورد ٨ حروف على الأقل', bad_login: 'الاسم أو الباسورد غلط', requests_disabled: 'طلب رؤية البلاط مقفول في الروم دي',
  already_requested: 'طلبت خلاص', no_such_player: 'مفيش حد بالكود ده', not_online: 'صاحبك مش أونلاين',
  timeout: 'النت بطيء، جرب تاني', side_locked: 'ناحية السحب اتقفلت خلاص', vote_open: 'استنى المتفرجين يصوتوا', vote_closed: 'التصويت خلص',
  already_voted: 'إنت صوّت خلاص', spectators_only: 'التصويت للمتفرجين بس', benched: 'استنى نص دقيقة، الكرسي للمتفرجين الأول',
  already_shuffling: 'حد سبقك وبيسيّق', ordering_closed: 'القهوجي مشي', already_ordered: 'طلبك اتسجل خلاص', already_registered: 'الحساب متسجل خلاص',
};
export const say = (e?: string) => ERRORS[e ?? ''] ?? 'حصلت مشكلة، جرب تاني';
