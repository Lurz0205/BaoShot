import { SlashCommandBuilder } from 'discord.js';

export const coquayCommand = new SlashCommandBuilder()
  .setName('coquay')
  .setDescription('Cò Quay Shotgun sinh tử — Đấu Rank 8 bậc, Solo, 1v1, Multiplayer 4 người')
  .addSubcommand((sub) =>
    sub
      .setName('solo')
      .setDescription('Đấu trí 1v1 trực tiếp với Chủ Sòng (Dealer AI)')
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Đấu Rank cố định cược 2 điểm rank? (Thắng +2 / Thua -2, mặc định: Bật)')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Chọn thể thức 1 hiệp đấu nhanh hay 3 hiệp (Mặc định: 3 hiệp)')
          .addChoices(
            { name: '1 Hiệp (Đấu nhanh sinh tử)', value: 1 },
            { name: '3 Hiệp (Best of 3)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật vòng quay hình phạt hài hước cho kẻ thua? (Mặc định: Bật)')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('pvp')
      .setDescription('Mở bàn đấu trí 1v1 với bạn bè trong server')
      .addUserOption((opt) =>
        opt
          .setName('doi_thu')
          .setDescription('Thách đấu đích danh 1 người (bỏ trống để ai cũng ngồi vào được)')
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Đấu Rank cố định cược 2 điểm rank? (Thắng +2 / Thua -2, mặc định: Bật)')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Chọn 1 hiệp đấu nhanh hay 3 hiệp (Mặc định: 3 hiệp)')
          .addChoices(
            { name: '1 Hiệp (Đấu nhanh sinh tử)', value: 1 },
            { name: '3 Hiệp (Best of 3)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật vòng quay hình phạt hài hước cho kẻ thua? (Mặc định: Bật)')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('multi')
      .setDescription('Mở bàn Multiplayer sinh tồn 2-4 người tranh hũ điểm Rank!')
      .addIntegerOption((opt) =>
        opt
          .setName('so_nguoi')
          .setDescription('Số ghế tối đa của bàn (2-4 người, mặc định 4)')
          .addChoices(
            { name: '2 Người', value: 2 },
            { name: '3 Người', value: 3 },
            { name: '4 Người', value: 4 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('rank')
          .setDescription('Đấu Rank cố định cược 2 điểm mỗi người? (Sống sót cuối ăn trọn hũ!)')
          .setRequired(false)
      )
      .addIntegerOption((opt) =>
        opt
          .setName('so_hiep')
          .setDescription('Thể thức 1 hiệp hay 3 hiệp (Mặc định: 1 hiệp cho nhanh gọn)')
          .addChoices(
            { name: '1 Hiệp (Đấu nhanh sinh tử)', value: 1 },
            { name: '3 Hiệp (Best of 3)', value: 3 }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt
          .setName('hinh_phat')
          .setDescription('Bật hình phạt hài hước cho người gục cuối? (Mặc định: Bật)')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('rank')
      .setDescription('Xem thẻ bậc Rank Pixel Art của bạn và lộ trình 8 cấp bậc Rank')
      .addUserOption((opt) =>
        opt
          .setName('nguoi_choi')
          .setDescription('Xem thẻ Rank của người chơi khác (bỏ trống để xem của bạn)')
          .setRequired(false)
      )
  )
  .addSubcommand((sub) =>
    sub
      .setName('bxh')
      .setDescription('Xem Bảng Xếp Hạng Top 10 Cao Thủ kèm huy hiệu Rank Pixel Art')
  )
  .addSubcommand((sub) =>
    sub
      .setName('voice')
      .setDescription('Bật/tắt âm thanh shotgun & bình luận tiếng Việt trong kênh Voice')
  )
  .addSubcommand((sub) =>
    sub
      .setName('luat')
      .setDescription('Xem nhanh luật chơi, cài đặt tự phát GIF và công dụng 10 vật phẩm')
  )
  .addSubcommand((sub) =>
    sub
      .setName('dong')
      .setDescription('Đóng bàn Cò Quay Shotgun hiện tại trong kênh này')
  );

export const ALL_COMMANDS = [coquayCommand];
