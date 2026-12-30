import type { PenaltyCard } from './types';

export const PENALTY_POOL: PenaltyCard[] = [
  {
    id: 'clown_nick',
    title: 'Đổi Biệt Danh 10 Phút',
    detail: 'Đổi nickname server thành "Nạn Nhân Shotgun" trong vòng 10 phút không cãi.',
  },
  {
    id: 'meow_tax',
    title: 'Thuế Meo Meo',
    detail: '3 tin nhắn tiếp theo trong server bắt buộc kết thúc bằng "meo meo ~".',
  },
  {
    id: 'flatter_winner',
    title: 'Khen Thảo Mai Công Khai',
    detail: 'Nhắn 1 câu khen đối thủ cực kỳ thảo mai và chân thành ngay tại kênh chung.',
  },
  {
    id: 'no_khong',
    title: 'Cấm Chữ "Không"',
    detail: 'Trong 5 phút chat tiếp theo, tuyệt đối không được gõ chữ "không" hay "ko".',
  },
  {
    id: 'milk_tea_debt',
    title: 'Sổ Nợ Trà Sữa',
    detail: 'Chính thức ghi sổ nợ người thắng 1 ly nước mía hoặc trà sữa full topping.',
  },
  {
    id: 'voice_confess',
    title: 'Thú Tội Trên Mic',
    detail: 'Bật mic (hoặc nhắn chat) đọc to: "Tay tôi quá thúi, xin bái phục cao thủ!"',
  },
  {
    id: 'emoji_only',
    title: 'Khóa Mõm Dùng Emoji',
    detail: 'Trong 3 phút tới chỉ được giao tiếp bằng emoji, cấm gõ chữ cái.',
  },
  {
    id: 'apologize_gun',
    title: 'Xin Lỗi Khẩu Súng',
    detail: 'Viết 1 câu xin lỗi trang trọng gửi tới khẩu shotgun 12-gauge vì đã xem thường nó.',
  },
];

export const LIVE_HIT_SELF_QUIPS = [
  'Tự bóp cò ăn trọn phát ĐẠN ĐỎ — pha xử lý đi vào lòng đất!',
  'ĐÙNG! Tự vả bằng đạn thật, khói bốc nghi ngút giữa bàn!',
  'Tự tin thái quá rồi bạn ơi — viên ĐỎ nổ thẳng vào mặt!',
  'Coi thường khẩu 12-gauge và cái kết đắng ngắt!',
  'Pha tự hủy đỉnh cao, đồng đội chỉ biết ôm đầu cười!',
  'Đỏ lòm luôn! Tay run hay cố tình tặng điểm thế bạn ơi?',
];

export const LIVE_HIT_OPPONENT_QUIPS = [
  'ĐÙNG! Trúng đạn ĐỎ cực gắt — bay màu điện tích!',
  'Nổ tung mặt bàn! Một phát 12-gauge không trượt phát nào!',
  'Ái chà, ăn trọn chì nóng — tiếng máy kích tim kêu ré lên!',
  'Bắn quá khét! Viên đỏ xé toạc bầu không khí lạnh lẽo!',
  'Không thương tiếc! Một cú nã đạn lạnh lùng đúng sách giáo khoa!',
  'Khói lửa mù mịt! Đối thủ chỉ biết ngậm ngùi nhìn tim bay màu!',
];

export const BLANK_SELF_QUIPS = [
  'TẠCH! Đạn XANH — hú hồn thoát chết và GIỮ LUÔN LƯỢT BẮN!',
  'Cạch... may quá là đạn giả! Tim còn nguyên, tiếp tục cầm súng!',
  'Khói xám bốc nhẹ — quá lì đòn! Giữ luôn lượt bắn tiếp theo!',
  'Thần may mắn gõ cửa! Tiếng tạch khô khốc giúp bạn bắn tiếp!',
  'Đạn giả! Tim đập thình thịch nhưng vẫn giữ chặt quyền cầm súng!',
  'Hú vía! Chưa tới số đâu — bắn thêm phát nữa đi nào!',
];

export const BLANK_OPPONENT_QUIPS = [
  'TẠCH! Rất tiếc là đạn XANH — đối thủ cười khẩy cướp lượt!',
  'Cạch... khói xám bốc nhẹ. Đối thủ còn nguyên, tới lượt kế tiếp!',
  'Hụt kèo rồi! Nòng súng chỉ kêu cạch một tiếng đầy cay cú.',
  'Trượt pha kết liễu! Viên xanh lè làm người bắn đứng hình luôn.',
  'Đối thủ nhếch mép cười tươi — đạn giả nhé cưng!',
  'Ôi trời ơi tiếng tạch chí mạng! Nhường súng cho bên kia ngay!',
];

export const DEALER_TAUNTS = [
  'Chủ Sòng cười khẩy trong bóng tối: "Chắc tay chưa đấy?"',
  'Màn hình CRT rè lên. Chủ Sòng chậm rãi đẩy khẩu shotgun ra giữa bàn.',
  'Chủ Sòng nhe răng trắng toát: "Đạn đỏ hay xanh, số phận tự chọn."',
  'Đèn trên bàn chớp tắt. Chủ Sòng gõ nhẹ lên nòng súng chờ máu đổ.',
];

// --- RICH RANDOMIZED VIETNAMESE TTS COMMENTARY POOLS ---

export function pickRandom<T>(list: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * list.length);
  return list[Math.min(list.length - 1, Math.max(0, idx))];
}

function renderTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}

export const TTS_POOLS = {
  lobbyReadyOne: [
    '{name} đã ký tên và sẵn sàng! Còn ai dám bước lên bàn không?',
    '{name} đã vào ghế nóng! Đang chờ đối thủ tiếp theo xác nhận.',
    'Một chiến binh đã chốt kèo! {name} sẵn sàng bóp cò rồi.',
    '{name} vừa lên nòng tinh thần! Ai còn lại bấm sẵn sàng nhanh nào.',
  ],
  matchStart: [
    'Trận đấu chính thức bắt đầu! Phát đồ và nạp {total} viên đạn mới, nhớ nhìn kỹ để tự đếm! Lượt đầu thuộc về {starter}!',
    'Cửa hầm đóng sập! Đã phát đồ và nạp {total} viên vào khay — tự đếm Đỏ Xanh nhé! {starter} cầm súng trước!',
    'Đủ người rồi, khai hỏa thôi! {total} viên đạn đã lên khay xáo kín. Mời {starter} đi nước đầu!',
    'Ánh đèn neon bật sáng! Phát đồ và nạp {total} viên vào buồng đạn. {starter} lĩnh xướng phát mở màn!',
  ],
  reloadRack: [
    'Hết sạch đạn rồi! Phát thêm đồ và xáo băng mới gồm {total} viên — nhớ nhìn kỹ tự đếm! Tới lượt {next}!',
    'Tiếng lạch cạch vang lên! Băng đạn mới có {total} viên, tập trung đếm màu trên khay! Mời {next} cầm súng!',
    'Nạp lại đạn nào anh em ơi! Phát thêm đồ tiếp tế và xáo {total} viên mới. Lượt của {next}!',
    'Kéo nòng lên đạn mới! Trong súng giờ có {total} viên đạn vừa xáo. {next} chuẩn bị bóp cò!',
  ],
  nextRound: [
    'Hết hiệp rồi! {winner} xuất sắc giành chiến thắng hiệp vừa rồi! Bước sang hiệp {round}, phát đồ và nạp {total} viên mới!',
    '{winner} ăn gọn hiệp trước! Giờ là hiệp {round} với bộ đồ mới toanh và {total} viên đạn! {next} đi trước!',
    'Màn hình chớp sáng sang hiệp {round}! {winner} vừa ghi điểm. Nạp lại {total} viên đạn, nhớ tự đếm! Mời {next}!',
    'Quá căng thẳng! {winner} lấy xong hiệp vừa rồi. Chuẩn bị hiệp {round}: phát đồ mới và {total} viên đạn. Tới lượt {next}!',
  ],
  liveHitOpponent: [
    'Đùng! {actor} bắn thẳng vào {victim}, nổ bay {dmg} tim!',
    'Một phát cực gắt từ {actor}! {victim} ăn trọn đạn đỏ, mất {dmg} tim!',
    'Chính xác tuyệt đối! {actor} tiễn {victim} mất {dmg} tim trong chớp mắt!',
    'Ầm! Khói bốc nghi ngút! {victim} lãnh đủ {dmg} sát thương từ tay {actor}!',
    'Không trượt phát nào! {actor} cho {victim} nếm mùi 12 gauge, bay {dmg} tim!',
  ],
  liveHitOpponentX2: [
    'Đùng! Nòng cưa nhân đôi sát thương! {actor} thổi bay 2 tim của {victim}!',
    'Quá tàn khốc! Cú nã nòng cưa của {actor} khiến {victim} mất trắng 2 tim!',
    'Chí mạng nhân hai! {actor} nổ nòng cưa cực cháy, {victim} bay màu 2 tim!',
    'Bùm! Phát đạn nhân đôi uy lực! {victim} choáng váng mất liền 2 tim!',
  ],
  liveHitSelf: [
    'Đùng! Ối giời ơi, {actor} tự bắn trúng đạn đỏ, bay luôn {dmg} tim!',
    'Pha tự hủy đi vào lòng đất! {actor} tự vả bằng đạn thật, mất {dmg} tim!',
    'Thôi xong! {actor} tự tin quá đà và tự trừ mình {dmg} tim!',
    'Ầm! Đạn đỏ nổ ngay trước mặt! {actor} tự làm mình mất {dmg} tim!',
    'Quá đen cho {actor}! Tự bóp cò ăn ngay viên đỏ, bay {dmg} tim!',
  ],
  blankSelf: [
    'Tạch! Đạn xanh! {actor} hú hồn thoát chết và giữ luôn lượt bắn!',
    'Cạch một tiếng đầy kịch tính! {actor} gặp đạn giả, tiếp tục cầm súng!',
    'May quá trời ơi! Đạn xanh cứu {actor} và tặng thêm lượt bắn tiếp!',
    'Khói xám bốc nhẹ! {actor} quá lì, giữ luôn quyền cầm súng!',
    'Chưa tới số! {actor} tự bắn dính đạn xanh, giữ nguyên lượt!',
  ],
  blankOpponent: [
    'Tạch! Rất tiếc cho {actor}, đó là đạn xanh! {victim} cười tươi rói.',
    'Cạch! Đạn giả rồi! {victim} thoát nạn còn {actor} chỉ biết tiếc hùi hụi.',
    'Trượt kèo rồi {actor} ơi! {victim} đứng đó nhếch mép cười khẩy.',
    'Tiếng tạch vang lên! {victim} vẫn nguyên vẹn, khẩu súng đổi chủ!',
    'Đen thôi đỏ quên đi! {actor} bắn trúng đạn xanh vào {victim}.',
  ],
  eliminated: [
    '{victim} đã bị loại khỏi bàn đấu! Còn lại {alive} người sinh tồn!',
    'Tạm biệt {victim}! Cuộc chơi giờ chỉ còn {alive} chiến binh!',
    '{victim} gục ngã trên bàn! {alive} người còn lại tiếp tục đấu sinh tử!',
  ],
  turnNext: [
    'Tới lượt {next}.',
    'Khẩu súng chuyển sang tay {next}.',
    'Mời {next} lên đạn suy tính.',
    'Đến phiên {next} ra quyết định.',
  ],
  cuffedSkip: [
    '{victim} đang bị còng tay mất lượt! {actor} tiếp tục cầm súng!',
    'Còng sắt khóa chặt! {victim} ngồi nhìn, {actor} bắn tiếp!',
    '{victim} bị xích cứng rồi! Quyền kiểm soát vẫn thuộc về {actor}!',
  ],
  victory: [
    'Trận đấu kết thúc! Chúc mừng {winner} giành chiến thắng áp đảo!',
    'Hạ màn! {winner} là kẻ sống sót cuối cùng trên bàn Cò Quay!',
    'Vinh quang gọi tên {winner}! Một chiến thắng đầy bản lĩnh!',
    'Xong kèo! {winner} chốt hạ trận đấu cực kỳ thuyết phục!',
  ],
  itemMag: [
    '{actor} giơ kính lúp soi kín viên đạn đang nằm trong nòng.',
    '{actor} ghé mắt qua kính lúp, nở nụ cười đầy bí hiểm.',
    'Bí mật buồng đạn vừa lộ diện trước kính lúp của {actor}.',
    '{actor} soi trộm viên đạn đầu tiên bằng kính lúp.',
  ],
  itemSaw: [
    '{actor} rút cưa sắt cưa cụt nòng súng! Phát tới nhân đôi sát thương!',
    'Tiếng cưa sắt rít lên ghê rợn! {actor} kích hoạt sát thương gấp đôi!',
    'Nguy hiểm cực độ! {actor} đã cưa nòng, đạn đỏ giờ trừ thẳng hai tim!',
    '{actor} chơi lớn, cưa phăng đầu nòng shotgun cho phát bắn hủy diệt!',
  ],
  itemBeer: [
    '{actor} nốc cạn lon bia, kéo cò xả ra một viên {shell}.',
    'Ực một ngụm mát lạnh! {actor} đẩy thẳng viên {shell} ra ngoài.',
    '{actor} làm lon bia giải khát, tống khứ viên {shell} khỏi nòng súng.',
    'Lạch cạch! Nhờ lon bia hơi, {actor} bỏ qua một viên {shell}.',
  ],
  itemCigHeal: [
    '{actor} rít một hơi thuốc lá, bình tĩnh hồi lại một tim.',
    'Làn khói trắng bay lên, {actor} hồi phục thêm một điện tích.',
    '{actor} châm điếu thuốc lấy lại tinh thần, cộng ngay một tim.',
  ],
  itemCigFull: [
    '{actor} rít thuốc lá cho ngầu chứ máu vẫn đang đầy nguyên.',
    '{actor} thả khói khét lẹt để thị uy đối thủ.',
  ],
  itemCuffs: [
    '{actor} khóa còng tay {victim}! Mất trắng lượt tiếp theo rồi.',
    'Cạch! {victim} bị {actor} xích chặt vào ghế, ngồi xem lượt tới nhé!',
    '{actor} tung còng sắt trói chân {victim}! Chuẩn bị combo liên hoàn!',
  ],
  itemPhone: [
    '{actor} áp điện thoại cùi lên tai, nghe giọng lạ thì thầm tin mật.',
    'Tiếng rè rè vang lên! {actor} vừa nhận mật báo từ chiếc điện thoại cùi.',
    'Đầu dây bên kia vừa tiết lộ bí mật băng đạn cho {actor}.',
  ],
  itemInverter: [
    '{actor} gạt công tắc bộ đảo cực! Đỏ hay xanh giờ đã đảo lộn hết rồi!',
    'Tạch! {actor} âm thầm tráo cực viên đạn đang nằm trong nòng!',
    'Đánh lừa cực gắt! {actor} vừa dùng bộ đảo cực đổi màu viên đạn!',
  ],
  itemMedsHeal: [
    'Nhân phẩm cực đỉnh! {actor} uống thuốc hết hạn mà hồi tận {heal} tim!',
    'Hên hết phần thiên hạ! {actor} nuốt thuốc quá đát, tăng {heal} tim!',
    'Chơi hệ tâm linh thành công! {actor} hồi ngon ơ {heal} tim!',
  ],
  itemMedsPoison: [
    'Ôi trời ơi! {actor} uống nhầm thuốc mốc, ngộ độc mất một tim!',
    'Pha đánh bạc thất bại! Thuốc hết hạn làm {actor} bay màu một tim!',
    'Đau bụng rồi! {actor} trúng độc từ lọ thuốc quá đát, trừ một tim!',
  ],
  itemJammer: [
    '{actor} bật máy phá sóng! Túi đồ của {victim} bị khóa sạch lượt tới!',
    'Xung điện từ quét qua! {victim} phải bắn tay không ở lượt sau!',
    '{actor} cắt sóng {victim}! Hết đường dùng vật phẩm luôn nhé!',
  ],
  itemAdrenaline: [
    '{actor} chích liều Adrenaline, giật phăng {item} của {victim}!',
    'Quá gắt! {actor} lên cơn Adrenaline, cướp trắng {item} trên tay {victim}!',
    '{actor} lao tới cướp ngay {item} của {victim} để dùng liền!',
  ],
} as const;

export function pickTts(
  key: keyof typeof TTS_POOLS,
  vars: Record<string, string | number>,
  rng: () => number
): string {
  const tpl = pickRandom(TTS_POOLS[key], rng);
  return renderTemplate(tpl, vars);
}

/**
 * Push concise line into the 1-3 line compact live feed on the single board.
 */
export function pushFeed(feed: string[], line: string, maxLines = 3): string[] {
  const cleaned = line.trim();
  if (!cleaned) return feed;
  const next = [...feed, cleaned];
  return next.slice(-maxLines);
}
