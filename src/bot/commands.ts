import { SlashCommandBuilder } from 'discord.js';

export const coquayCommand = new SlashCommandBuilder()
  .setName('coquay')
  .setDescription('Chơi Cò Quay Shotgun đấu trí 1 đến 4 người, tính điểm xếp hạng 8 bậc.')
  .addSubcommand((sub) =>
    sub
      .setName('solo')
      .setDescription('Bạn chơi một mình đấu trực tiếp với Chủ Sòng.')
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Bật đấu tính điểm xếp hạng: thắng cộng 2 điểm, thua trừ 2 điểm. Mặc định là bật.')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Chọn chơi 1 hiệp nhanh hoặc 3 hiệp thắng 2. Mặc định là 3 hiệp.')
          .addChoices(
            { name: '1 hiệp (Chơi nhanh)', value: 1 },
            { name: '3 hiệp (Ai thắng 2 hiệp trước thắng)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật hình phạt vui cho người thua sau khi hết trận. Mặc định là bật.')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('pvp')
      .setDescription('Mở bàn đấu tay đôi 2 người với bạn bè trong server.')
      .addUserOption((opt) =>
        opt
          .setName('doi_thu')
          .setDescription('Chọn sẵn 1 người để thách đấu, hoặc bỏ trống để ai cũng vào ngồi được.')
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Bật đấu tính điểm xếp hạng: thắng cộng 2 điểm, thua trừ 2 điểm. Mặc định là bật.')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Chọn chơi 1 hiệp nhanh hoặc 3 hiệp thắng 2. Mặc định là 3 hiệp.')
          .addChoices(
            { name: '1 hiệp (Chơi nhanh)', value: 1 },
            { name: '3 hiệp (Ai thắng 2 hiệp trước thắng)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật hình phạt vui cho người thua sau khi hết trận. Mặc định là bật.')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('multi')
      .setDescription('Mở bàn chơi từ 2 đến 4 người cùng lúc, người sống sót cuối cùng sẽ thắng.')
      .addIntegerOption((opt) =>
        opt
          .setName('so_nguoi')
          .setDescription('Chọn số ghế tối đa của bàn từ 2 đến 4 người. Mặc định là 4 người.')
          .addChoices(
            { name: '2 người', value: 2 },
            { name: '3 người', value: 3 },
            { name: '4 người', value: 4 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Bật đấu tính điểm: mỗi người đặt 2 điểm, người thắng cuối ăn trọn. Mặc định là bật.')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Chọn chơi 1 hiệp nhanh hoặc 3 hiệp thắng 2. Mặc định là 1 hiệp.')
          .addChoices(
            { name: '1 hiệp (Chơi nhanh)', value: 1 },
            { name: '3 hiệp (Ai thắng 2 hiệp trước thắng)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật hình phạt vui cho người bị loại cuối cùng. Mặc định là bật.')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('rank')
      .setDescription('Xem điểm xếp hạng, bậc hạng hiện tại và bảng 8 bậc hạng của bạn.')
      .addUserOption((opt) =>
        opt
          .setName('nguoi_choi')
          .setDescription('Chọn một người khác để xem hồ sơ của họ, hoặc bỏ trống để xem của bạn.')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('hoso')
      .setDescription('Tạo hoặc sửa hồ sơ người chơi: đặt tên hiển thị và chọn 1 trong 16 ảnh đại diện.')
  )
  .addSubcommand((sub) =>
    sub
      .setName('bxh')
      .setDescription('Xem bảng xếp hạng 10 người có điểm cao nhất trong server này.')
  )
  .addSubcommand((sub) =>
    sub
      .setName('voice')
      .setDescription('Bật hoặc tắt tiếng súng và giọng đọc tiếng Việt trong kênh thoại.')
  )
  .addSubcommand((sub) =>
    sub
      .setName('luat')
      .setDescription('Xem luật chơi đầy đủ, cách bật tự chạy ảnh động và công dụng 10 món đồ.')
  )
  .addSubcommand((sub) =>
    sub
      .setName('dong')
      .setDescription('Đóng bàn Cò Quay Shotgun đang mở trong kênh nhắn tin này.')
  );

export const playCommand = new SlashCommandBuilder()
  .setName('play')
  .setDescription('Mở sảnh tổng hợp BaoShot: chọn Cò Quay Shotgun, Vịt Nổ, Hồ Sơ hoặc Bảng Xếp Hạng.');

export const vitnoCommand = new SlashCommandBuilder()
  .setName('vitno')
  .setDescription('Chơi Vịt Nổ (2 đến 6 người + Bot Vịt) phong cách sòng ngầm retro pixel.')
  .addSubcommand((sub) =>
    sub
      .setName('choi')
      .setDescription('Mở bàn Vịt Nổ mới trong kênh này (có thể bật/tắt Gói Mở Rộng & Bóp Cò ở sảnh).')
      .addIntegerOption((opt) =>
        opt
          .setName('so_nguoi')
          .setDescription('Số ghế tối đa của bàn từ 2 đến 6 người. Mặc định là 4 người.')
          .addChoices(
            { name: '2 người', value: 2 },
            { name: '3 người', value: 3 },
            { name: '4 người', value: 4 },
            { name: '5 người', value: 5 },
            { name: '6 người', value: 6 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('goi_mo_rong')
          .setDescription('Bật 10 lá Gói Mở Rộng (Vịt Đen Hạt Nhân, Chồng Giáp Vịt, Đóng Thuế...). Mặc định bật.')
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('bop_co')
          .setDescription('Bật Bóp Cò Liều Mạng 1/6 khi hết Dập Ngòi. Mặc định bật.')
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật phạt tắt mic 10 giây trong kênh thoại khi nổ Vịt. Mặc định bật.')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('voice')
      .setDescription('Chuyển chế độ âm thanh Vịt Nổ: Tắt, Chỉ SFX hoặc SFX + Giọng Đọc TTS.')
      .addStringOption((opt) =>
        opt
          .setName('che_do')
          .setDescription('Chọn trực tiếp chế độ âm thanh (bỏ trống để chuyển vòng).')
          .addChoices(
            { name: 'Tắt âm thanh', value: 'off' },
            { name: 'Chỉ SFX (không giọng đọc)', value: 'sfx' },
            { name: 'SFX + Giọng Đọc TTS', value: 'sfx_tts' }
          )
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('luat')
      .setDescription('Xem luật chơi Vịt Nổ, danh sách 23 lá bài, Combo và cơ chế Bóp Cò Liều Mạng.')
  )
  .addSubcommand((sub) =>
    sub
      .setName('dong')
      .setDescription('Đóng bàn Vịt Nổ đang mở trong kênh nhắn tin này.')
  );

export const ALL_COMMANDS = [playCommand, coquayCommand, vitnoCommand];

