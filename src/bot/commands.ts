import { SlashCommandBuilder } from 'discord.js';

export const coquayCommand = new SlashCommandBuilder()
  .setName('coquay')
  .setDescription('Cò Quay Shotgun sinh tử — Solo, 1v1, Multiplayer 4 người, Cược điểm & BXH')
  .addSubcommand((sub) =>
    sub
      .setName('solo')
      .setDescription('Đấu trí 1v1 trực tiếp với Chủ Sòng (Dealer AI)')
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
      .addIntegerOption((opt) =>
        opt
          .setName('cuoc')
          .setDescription('Đặt cược điểm đấu với Chủ Sòng (0 = đánh thường vẫn có điểm rank)')
          .setMinValue(0)
          .setMaxValue(100000)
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
      .addIntegerOption((opt) =>
        opt
          .setName('cuoc')
          .setDescription('Mức cược điểm mỗi người (Thắng ăn trọn hũ!)')
          .setMinValue(0)
          .setMaxValue(100000)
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
      .setDescription('Mở bàn Multiplayer sinh tồn 2-4 người tranh hũ cược!')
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
      .addIntegerOption((opt) =>
        opt
          .setName('cuoc')
          .setDescription('Mức cược điểm mỗi người (Kẻ sống sót cuối ăn trọn hũ!)')
          .setMinValue(0)
          .setMaxValue(100000)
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
      .setName('bxh')
      .setDescription('Xem Bảng Xếp Hạng Top cao thủ và số điểm hiện tại của bạn')
  )
  .addSubcommand((sub) =>
    sub
      .setName('diemdanh')
      .setDescription('Điểm danh nhận +500 điểm mỗi ngày (hoặc cứu trợ +300 điểm khi cháy túi)')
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
