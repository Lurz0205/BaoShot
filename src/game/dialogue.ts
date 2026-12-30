import type { PenaltyCard } from './types';

export const PENALTY_POOL: PenaltyCard[] = [
  {
    id: 'clown_nick',
    title: 'Đổi Biệt Danh 10 Phút',
    detail: 'Bạn đổi tên hiển thị trong server thành "Tay Bắn Khá Đen" trong vòng 10 phút.',
  },
  {
    id: 'meow_tax',
    title: 'Thêm Đuôi Dễ Thương',
    detail: 'Ba tin nhắn tiếp theo của bạn trong kênh phải kết thúc bằng chữ "nha bạn yêu".',
  },
  {
    id: 'flatter_winner',
    title: 'Khen Người Thắng Công Khai',
    detail: 'Bạn nhắn một câu khen người thắng thật lòng ngay tại kênh chat chung.',
  },
  {
    id: 'no_khong',
    title: 'Cấm Dùng Chữ "Không"',
    detail: 'Trong 5 phút chat tiếp theo, bạn không được gõ chữ "không" hay "ko".',
  },
  {
    id: 'milk_tea_debt',
    title: 'Ghi Sổ Nợ Nước',
    detail: 'Bạn chính thức nợ người thắng một ly nước mía hoặc trà sữa trong lần gặp tới.',
  },
  {
    id: 'voice_confess',
    title: 'Nhận Thua Trên Mic',
    detail: 'Bạn bật mic hoặc nhắn chat câu: "Hôm nay mình tính đạn hơi ẩu, xin nhận thua."',
  },
  {
    id: 'emoji_only',
    title: 'Chỉ Chat Bằng Biểu Cảm',
    detail: 'Trong 3 phút tới, bạn chỉ được nhắn bằng biểu cảm và không được gõ chữ cái.',
  },
  {
    id: 'apologize_gun',
    title: 'Xin Lỗi Băng Đạn',
    detail: 'Bạn nhắn một câu xin lỗi tử tế gửi tới khẩu súng vì đã đoán trượt đạn.',
  },
];

export const LIVE_HIT_SELF_QUIPS = [
  'Tự tin quá mức rồi đấy.',
  'Pha này chắc quên đếm đạn rồi.',
  'Cầm súng mà tự làm khó mình luôn.',
  'Lần sau nhớ soi kỹ hơn nhé.',
  'Không ai ép mà vẫn tự chọn phát này.',
  'Đúng là tin vào cảm giác không phải lúc nào cũng ổn.',
];

export const LIVE_HIT_OPPONENT_QUIPS = [
  'Tính đạn rất chuẩn.',
  'Một phát bắn gọn gàng.',
  'Đối thủ chưa kịp trở tay luôn.',
  'Chọn mục tiêu rất dứt khoát.',
  'Pha xử lý rất chắc tay.',
  'Nhớ đạn tốt nên bắn không trượt.',
];

export const BLANK_SELF_QUIPS = [
  'Số còn đỏ đấy.',
  'Liều nhưng lần này lại ăn.',
  'Đoán đúng đạn xanh rồi.',
  'May mà không phải đạn đỏ.',
  'Giữ được lượt bắn tiếp luôn.',
  'Quyết định rất táo bạo.',
];

export const BLANK_OPPONENT_QUIPS = [
  'Tiếc quá, hụt mất cơ hội rồi.',
  'Đối thủ thở phào nhẹ nhõm luôn.',
  'Nhớ nhầm màu đạn rồi phải không.',
  'Thế là phải đưa súng sang bên kia.',
  'Hơi tiếc cho phát bắn vừa rồi.',
  'Lần này đối thủ gặp may rồi.',
];

export const DEALER_TAUNTS = [
  'Chủ Sòng nhìn bạn và hỏi: "Bạn chắc chắn muốn bắn phát này chưa?"',
  'Chủ Sòng đặt khẩu súng ra giữa bàn rồi chờ bạn chọn lượt.',
  'Chủ Sòng cười nhẹ: "Đạn đỏ hay đạn xanh, xem ai nhớ giỏi hơn nào."',
  'Chủ Sòng gõ nhẹ lên bàn, ra hiệu tới lượt bạn quyết định.',
];

export function pickRandom<T>(list: readonly T[], rng: () => number): T {
  const idx = Math.floor(rng() * list.length);
  return list[Math.min(list.length - 1, Math.max(0, idx))];
}

function renderTemplate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key: string) => String(vars[key] ?? ''));
}

export const TTS_POOLS = {
  lobbyReadyOne: [
    '{name} đã nhập tên và sẵn sàng rồi. Ai còn lại vào luôn cho đủ bàn nhé.',
    '{name} đã chốt chỗ xong. Đang chờ người tiếp theo bấm sẵn sàng.',
    '{name} đã sẵn sàng vào trận rồi đấy. Còn ai chưa bấm thì vào nhanh nào.',
    '{name} đã ngồi vào bàn rồi. Chờ thêm người bấm sẵn sàng là mình bắt đầu luôn.',
  ],
  matchStart: [
    'Trận đấu bắt đầu rồi. Bàn đang phát đồ và nạp {total} viên vào băng đạn, mọi người nhớ nhìn kỹ để tự đếm màu nhé. {starter} đi lượt đầu.',
    'Đủ người rồi, mình vào trận luôn. Băng đạn đầu tiên có {total} viên, mọi người tự đếm đạn đỏ và đạn xanh trên khay nhé. {starter} bắn trước.',
    'Bắt đầu ván đấu nào. Đã phát đồ và nạp {total} viên vào băng đạn. Lượt đầu tiên thuộc về {starter}.',
    'Mọi người sẵn sàng cả rồi. Khay đạn có {total} viên, nhớ đếm kỹ trước khi xáo nhé. Mời {starter} đi trước.',
  ],
  reloadRack: [
    'Hết băng đạn cũ rồi. Bàn phát thêm đồ và nạp {total} viên mới, mọi người nhớ tự đếm màu nhé. Tới lượt {next}.',
    'Băng đạn đã trống. Đang phát thêm đồ và xáo {total} viên mới, nhớ nhìn kỹ khay đạn đấy. {next} cầm súng tiếp.',
    'Nạp lại băng đạn mới thôi. Có thêm đồ và {total} viên đạn mới trên khay. Lượt tiếp theo là của {next}.',
    'Đã hết đạn trong súng. Bàn vừa phát thêm đồ và nạp {total} viên mới. Tới lượt {next} quyết định.',
  ],
  nextRound: [
    'Hết hiệp rồi, {winner} vừa thắng hiệp vừa xong. Sang hiệp {round}, mọi người hồi đầy tim, nhận đồ mới và nạp {total} viên đạn. {next} đi trước.',
    '{winner} đã lấy xong hiệp trước. Bây giờ sang hiệp {round} với đồ mới và {total} viên đạn, nhớ tự đếm nhé. Tới lượt {next}.',
    'Bắt đầu hiệp {round} thôi. {winner} đang có lợi thế sau hiệp vừa rồi. Băng đạn mới có {total} viên, mời {next} đi trước.',
    'Sang hiệp {round} nào. {winner} vừa thắng hiệp trước. Mọi người nhận đồ mới và nhìn kỹ {total} viên trên khay nhé. Lượt đầu thuộc về {next}.',
  ],
  liveHitOpponent: [
    '{actor} bắn {victim} bằng đạn đỏ. {victim} mất {dmg} tim.',
    'Trúng đạn đỏ rồi. {actor} khiến {victim} mất {dmg} tim.',
    '{actor} bắn chuẩn thật. {victim} dính đạn đỏ và mất {dmg} tim.',
    'Viên đó là đạn đỏ. {actor} bắn trúng {victim}, trừ {dmg} tim.',
  ],
  liveHitOpponentX2: [
    '{actor} bắn {victim} bằng nòng đã cưa và trúng đạn đỏ. {victim} mất luôn 2 tim.',
    'Cú cưa sắt phát huy tác dụng rồi. {actor} bắn trúng đạn đỏ làm {victim} mất 2 tim.',
    'Rất đau cho {victim}. {actor} dùng nòng đã cưa bắn trúng đạn đỏ, trừ hẳn 2 tim.',
    'Đúng là đạn đỏ. Nhờ nòng đã cưa, {actor} làm {victim} mất ngay 2 tim.',
  ],
  liveHitSelf: [
    '{actor} tự bắn mình nhưng lại trúng đạn đỏ, mất {dmg} tim rồi.',
    'Hơi đen cho {actor}. Tự bắn mình trúng ngay đạn đỏ nên mất {dmg} tim.',
    '{actor} đoán nhầm rồi, viên đó là đạn đỏ nên tự mất {dmg} tim.',
    'Không may rồi. {actor} tự bắn trúng đạn đỏ và mất {dmg} tim.',
  ],
  blankSelf: [
    '{actor} tự bắn mình nhưng là đạn xanh nên không mất tim và được đi tiếp.',
    'Số còn đỏ đấy. {actor} tự bắn trúng đạn xanh nên vẫn giữ lượt.',
    'May cho {actor} nhé, viên đó là đạn xanh. {actor} tiếp tục cầm súng.',
    '{actor} đoán đúng đạn xanh rồi, không mất tim và được bắn tiếp.',
  ],
  blankOpponent: [
    '{actor} bắn {victim} nhưng là đạn xanh. {victim} không mất tim và tới lượt kế tiếp.',
    'Tiếc cho {actor}, viên đó là đạn xanh nên {victim} vẫn an toàn.',
    '{actor} bắn trượt kèo rồi. Đạn xanh nên {victim} không sao cả.',
    'Viên đó là đạn xanh. {victim} thở phào nhẹ nhõm, đổi lượt nhé.',
  ],
  eliminated: [
    '{victim} đã hết tim và rời bàn. Bây giờ còn lại {alive} người chơi.',
    '{victim} dừng cuộc chơi tại đây. Trên bàn còn {alive} người đấu tiếp.',
    '{victim} đã bị loại rồi. Còn {alive} người tiếp tục tranh thắng.',
  ],
  deathShot: [
    'Phát bắn kết liễu rồi. {victim} đã hết tim và ngã gục.',
    '{victim} đã mất hết tim sau phát đạn đỏ vừa rồi.',
    'Không còn tim nào nữa, {victim} dừng bước tại đây.',
  ],
  deathSelfShot: [
    '{actor} tự bắn trúng đạn đỏ và hết sạch tim rồi.',
    'Pha tự bắn cuối cùng khiến {actor} mất hết tim và thua luôn.',
  ],
  turnNext: [
    'Tới lượt {next}.',
    'Chuyển súng sang cho {next}.',
    'Đến lượt {next} chọn nước đi.',
    'Bây giờ là lượt của {next}.',
  ],
  cuffedSkip: [
    '{victim} đang bị còng tay nên mất lượt này. {actor} được đi tiếp.',
    'Vì {victim} vẫn đang bị còng tay nên {actor} giữ luôn lượt tiếp theo.',
    '{victim} phải ngồi chờ một lượt do bị còng tay. Tới lượt {actor} bắn tiếp.',
  ],
  victory: [
    'Trận đấu kết thúc rồi. Chúc mừng {winner} đã giành chiến thắng.',
    'Xong trận rồi nhé. {winner} là người chiến thắng cuối cùng.',
    'Chúc mừng {winner} thắng trận này. Chơi rất chắc tay đấy.',
    'Hết trận rồi. Phần thắng thuộc về {winner}.',
  ],
  itemMag: [
    '{actor} dùng Kính Lúp để xem viên đạn trong nòng.',
    '{actor} đang soi viên đạn hiện tại bằng Kính Lúp.',
    '{actor} vừa dùng Kính Lúp kiểm tra màu viên đạn đầu tiên.',
  ],
  itemSaw: [
    '{actor} dùng Cưa Sắt cắt ngắn nòng súng. Phát bắn kế tiếp nếu là đạn đỏ sẽ trừ 2 tim.',
    '{actor} vừa cưa nòng súng rồi đấy, cẩn thận phát bắn tiếp theo nhé.',
    '{actor} kích hoạt Cưa Sắt, đạn đỏ ở phát tới sẽ gây mất 2 tim.',
  ],
  itemBeer: [
    '{actor} uống Bia và bỏ ra một viên {shell} mà không mất lượt.',
    '{actor} dùng Bia để bỏ qua viên {shell} đang nằm trong nòng.',
    'Viên đạn vừa bị {actor} bỏ ra bằng Bia là {shell}.',
  ],
  itemCigHeal: [
    '{actor} dùng Thuốc Lá và hồi lại 1 tim.',
    '{actor} vừa hồi thêm 1 tim nhờ Thuốc Lá.',
    '{actor} dùng Thuốc Lá để lấy lại 1 tim.',
  ],
  itemCigFull: [
    '{actor} dùng Thuốc Lá nhưng tim đang đầy sẵn nên không hồi thêm được.',
    '{actor} dùng Thuốc Lá lúc máu đã đầy, hơi phí một chút nhé.',
  ],
  itemCuffs: [
    '{actor} dùng Còng Tay lên {victim}. {victim} sẽ bị mất lượt kế tiếp.',
    '{actor} vừa còng tay {victim} rồi, lượt sau {victim} phải ngồi xem thôi.',
    '{victim} bị {actor} còng tay nên sẽ mất một lượt.',
  ],
  itemPhone: [
    '{actor} nghe Điện Thoại để biết màu một viên đạn phía sau trong băng.',
    '{actor} vừa dùng Điện Thoại xem trước thông tin trong băng đạn.',
    '{actor} nhận được tin báo riêng từ Điện Thoại.',
  ],
  itemInverter: [
    '{actor} dùng Đảo Đạn. Viên đạn trong nòng vừa đổi màu rồi đấy.',
    '{actor} kích hoạt Đảo Đạn, đỏ thành xanh hoặc xanh thành đỏ.',
    'Viên đạn hiện tại trong nòng vừa bị {actor} đổi màu bằng Đảo Đạn.',
  ],
  itemMedsHeal: [
    '{actor} dùng Thuốc Hết Hạn và gặp may, hồi được {heal} tim.',
    'Hên cho {actor} nhé, uống Thuốc Hết Hạn mà hồi thêm {heal} tim.',
    '{actor} thử vận may với Thuốc Hết Hạn và hồi thành công {heal} tim.',
  ],
  itemMedsPoison: [
    '{actor} dùng Thuốc Hết Hạn nhưng bị phản tác dụng, mất 1 tim.',
    'Không may rồi, Thuốc Hết Hạn làm {actor} mất 1 tim.',
    '{actor} thử Thuốc Hết Hạn nhưng lần này bị trừ 1 tim.',
  ],
  itemJammer: [
    '{actor} dùng Phá Sóng lên {victim}. Lượt tới {victim} không dùng được đồ.',
    '{victim} bị {actor} phá sóng nên lượt sau phải bắn mà không có đồ.',
    '{actor} khóa túi đồ của {victim} trong lượt kế tiếp bằng Phá Sóng.',
  ],
  itemAdrenaline: [
    '{actor} dùng Adrenaline để lấy {item} của {victim} và dùng ngay.',
    '{actor} vừa dùng Adrenaline lấy mất {item} trên bàn của {victim}.',
    '{actor} kích hoạt Adrenaline, mượn nóng {item} của {victim} để dùng liền.',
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
