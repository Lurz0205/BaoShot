import 'dotenv/config';
import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  Client,
  EmbedBuilder,
  Events,
  GatewayIntentBits,
  MessageFlags,
  REST,
  Routes,
} from 'discord.js';
import { startHealthServer } from './health';
import { loadSpriteLibrary } from './render/surface';
import { ALL_COMMANDS } from './bot/commands';
import { GameSessionManager } from './bot/session-manager';
import { syncApplicationPixelEmojis } from './bot/pixel-emojis';
import { loadVitNoSprites } from './games/vit-no/sprites';
import { VitNoSessionManager } from './games/vit-no/session-manager';
import { buildVitRulesEmbed } from './games/vit-no/payload';

function buildPlayHubPayload() {
  const embed = new EmbedBuilder()
    .setColor(0xd99b26)
    .setTitle('SẢNH SÒNG NGẦM BAOSHOT')
    .setDescription(
      [
        'Chào mừng bạn vào sảnh tổng hợp **BaoShot** — chọn trò chơi bên dưới để mở bàn ngay trong kênh này:',
        '',
        '• **Vịt Nổ (2–6 người + Bot Vịt):** Đấu trí rút bài, 23 lá bài bản gốc + Gói Mở Rộng, chặn chồng **Nín! 5 giây** và **Bóp Cò Liều Mạng 1/6**.',
        '• **Cò Quay Shotgun (1–4 người):** Đấu súng shotgun sinh tử, 10 món đồ chiến thuật, xếp hạng 8 bậc.',
        '',
        '_Mẹo: Vào sẵn kênh thoại trước khi bấm mở bàn để tự động bật âm thanh & giọng đọc!_',
      ].join('\n')
    );

  const rowGames = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('hub:vitno')
      .setLabel('Chơi Vịt Nổ (2-6P)')
      .setStyle(ButtonStyle.Danger),
    new ButtonBuilder()
      .setCustomId('hub:coquay_solo')
      .setLabel('Cò Quay Solo')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub:coquay_pvp')
      .setLabel('Cò Quay PvP')
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId('hub:coquay_multi')
      .setLabel('Cò Quay Multi')
      .setStyle(ButtonStyle.Primary)
  );

  const rowMeta = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder()
      .setCustomId('hub:profile')
      .setLabel('Hồ Sơ & 16 Avatar')
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId('hub:bxh')
      .setLabel('Bảng Xếp Hạng')
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId('hub:vitno_rules')
      .setLabel('Luật Vịt Nổ')
      .setStyle(ButtonStyle.Secondary)
  );

  return { embeds: [embed], components: [rowGames, rowMeta] };
}

async function registerSlashCommands(
  token: string,
  appId: string,
  joinedGuildIds: string[]
): Promise<void> {
  const rest = new REST({ version: '10' }).setToken(token);
  const body = ALL_COMMANDS.map((c) => c.toJSON());
  const rawGuildId = process.env.DISCORD_GUILD_ID?.trim() ?? '';
  const validGuildId = /^\d{17,20}$/.test(rawGuildId) ? rawGuildId : '';
  const inviteUrl = `https://discord.com/oauth2/authorize?client_id=${appId}&permissions=3197952&scope=bot%20applications.commands`;

  const withRetry = async <T>(label: string, fn: () => Promise<T>): Promise<T> => {
    let lastErr: unknown;
    for (let attempt = 1; attempt <= 3; attempt++) {
      try {
        return await fn();
      } catch (err) {
        lastErr = err;
        const code = (err as { code?: number })?.code;
        if (code === 50001 || attempt === 3) throw err;
        console.warn(`[discord] ${label} attempt ${attempt} failed, retrying...`);
        await new Promise((r) => setTimeout(r, attempt * 1500));
      }
    }
    throw lastErr;
  };

  if (validGuildId) {
    if (!joinedGuildIds.includes(validGuildId)) {
      console.warn(
        `[discord] DISCORD_GUILD_ID (${validGuildId}) is not in joined servers [${joinedGuildIds.join(', ')}]. Falling back to global slash commands.`
      );
    } else {
      try {
        await withRetry(`guild command sync (${validGuildId})`, () =>
          rest.put(Routes.applicationGuildCommands(appId, validGuildId), { body })
        );
        console.log(
          `[discord] Auto-registered ${body.length} guild slash command(s) for guild ${validGuildId}`
        );
        return;
      } catch (err: unknown) {
        const code = (err as { code?: number })?.code;
        if (code === 50001) {
          console.warn(
            `[discord] Guild ${validGuildId} returned 50001 Missing Access. Re-invite bot with: ${inviteUrl}`
          );
        } else {
          console.warn(
            `[discord] Guild command sync failed for ${validGuildId}, falling back to global commands:`,
            err
          );
        }
      }
    }
  }

  await withRetry('global command sync', () =>
    rest.put(Routes.applicationCommands(appId), { body })
  );
  console.log(`[discord] Auto-registered ${body.length} global slash command(s) (appId=${appId})`);

  // Clear any stale per-guild commands left over from an earlier DISCORD_GUILD_ID deploy
  // so old guild commands never shadow or duplicate the freshly registered global commands.
  if (joinedGuildIds.length > 0 && joinedGuildIds.length <= 20) {
    for (const gid of joinedGuildIds) {
      try {
        const existingGuildCmds = (await rest.get(
          Routes.applicationGuildCommands(appId, gid)
        )) as unknown[];
        if (Array.isArray(existingGuildCmds) && existingGuildCmds.length > 0) {
          await rest.put(Routes.applicationGuildCommands(appId, gid), { body: [] });
          console.log(`[discord] Cleared ${existingGuildCmds.length} stale guild command(s) in guild ${gid}`);
        }
      } catch {
        // Ignore guilds without guild-command scope
      }
    }
  }
}

async function bootstrap(): Promise<void> {
  // 1) Preload all pixel art PNG sprites into RAM once (< 2MB total)
  const sprites = loadSpriteLibrary();
  const vitSprites = loadVitNoSprites();
  console.log(
    `[assets] Loaded ${Object.keys(sprites).length} Cò Quay sprites + ${Object.keys(vitSprites).length} Vịt Nổ sprites into memory`
  );

  // 2) Start hidden Render Free Tier keep-alive endpoint (GET /health -> 200 OK)
  await startHealthServer(Number(process.env.PORT) || 3000);

  // 3) NEVER connect to Discord Gateway inside Google AI Studio preview (prevents
  //    dual-bot token collisions & "Bàn đã hết hạn" / 10062 Unknown interaction on Render!)
  const isAiStudioPreview = Boolean(process.env.APPLET_ID || process.env.APPLET_DIR);
  const forcePreviewBot = process.env.FORCE_DISCORD_IN_PREVIEW === 'true';
  if (isAiStudioPreview && !forcePreviewBot) {
    console.log(
      '[discord] AI Studio preview detected — Discord bot login DISABLED so Render runs solo without conflict. (GET /health is live.)'
    );
    return;
  }

  // 4) Connect Discord Bot if DISCORD_TOKEN is configured
  const token = process.env.DISCORD_TOKEN?.trim();
  if (!token || token === 'YOUR_DISCORD_BOT_TOKEN') {
    console.warn(
      '[discord] DISCORD_TOKEN is not set. Running in standby mode (GET /health is live).'
    );
    return;
  }

  const sessions = new GameSessionManager();
  sessions.startGc();

  const vitno = new VitNoSessionManager(sessions.economy, sessions.voice, (ix, targetMatchId) =>
    sessions.openSharedProfileEditor(ix, targetMatchId)
  );
  vitno.startGc();

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
  });

  client.once(Events.ClientReady, async (readyClient) => {
    const appId = readyClient.application?.id ?? readyClient.user.id;
    const joinedGuildIds = Array.from(readyClient.guilds.cache.keys());
    console.log(
      `[discord] Logged in as ${readyClient.user.tag} (appId=${appId}, servers=${joinedGuildIds.length})`
    );

    // Register slash commands and sync emojis independently so neither can block the other on startup!
    await Promise.all([
      registerSlashCommands(token, appId, joinedGuildIds).catch((err) => {
        console.error('[discord] Failed auto-registering slash commands:', err);
      }),
      syncApplicationPixelEmojis(readyClient).catch((err) => {
        console.warn('[emojis] Emoji sync error (non-fatal):', err);
      }),
    ]);
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        if (interaction.commandName === 'play') {
          await interaction.reply(buildPlayHubPayload());
          return;
        }
        if (interaction.commandName === 'vitno') {
          await vitno.handleSlashCommand(interaction);
          return;
        }
        await sessions.handleSlashCommand(interaction);
      } else if (interaction.isButton() || interaction.isStringSelectMenu()) {
        if (interaction.isButton() && interaction.customId.startsWith('hub:')) {
          switch (interaction.customId) {
            case 'hub:vitno':
              await vitno.openLobby(interaction, { maxPlayers: 6 });
              return;
            case 'hub:coquay_solo':
              await sessions.openQuickCoquayLobby(interaction, 'dealer');
              return;
            case 'hub:coquay_pvp':
              await sessions.openQuickCoquayLobby(interaction, 'pvp');
              return;
            case 'hub:coquay_multi':
              await sessions.openQuickCoquayLobby(interaction, 'multi');
              return;
            case 'hub:profile':
              await sessions.openSharedProfileEditor(interaction, 'global');
              return;
            case 'hub:bxh':
              await sessions.openSharedLeaderboard(interaction);
              return;
            case 'hub:vitno_rules':
              await interaction.reply({
                embeds: [buildVitRulesEmbed()],
                flags: MessageFlags.Ephemeral,
              });
              return;
          }
        }
        if (interaction.customId.startsWith('vn:')) {
          await vitno.handleComponentInteraction(interaction);
          return;
        }
        await sessions.handleComponentInteraction(interaction);
      } else if (interaction.isModalSubmit()) {
        await sessions.handleModalSubmit(interaction);
      }
    } catch (err) {
      console.error('[discord] Unhandled interaction error:', err);
      if (interaction.isRepliable() && !interaction.replied && !interaction.deferred) {
        await interaction
          .reply({
            content:
              'Bot vừa gặp trục trặc nhỏ khi xử lý thao tác của bạn. Bạn hãy đợi một giây rồi bấm lại nhé.',
            flags: MessageFlags.Ephemeral,
          })
          .catch(() => {});
      }
    }
  });

  const shutdown = () => {
    sessions.stopGc();
    vitno.stopGc();
    client.destroy();
    process.exit(0);
  };
  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  process.on('unhandledRejection', (reason) => {
    console.warn('[runtime] Unhandled promise rejection:', reason);
  });

  await client.login(token);
}

bootstrap().catch((err) => {
  console.error('[fatal] Startup error:', err);
  process.exit(1);
});
