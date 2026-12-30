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

export const ALL_COMMANDS = [coquayCommand];
