import 'dotenv/config';
import { Client, Events, GatewayIntentBits, MessageFlags, REST, Routes } from 'discord.js';
import { startHealthServer } from './health';
import { loadSpriteLibrary } from './render/surface';
import { ALL_COMMANDS } from './bot/commands';
import { GameSessionManager } from './bot/session-manager';
import { syncApplicationPixelEmojis } from './bot/pixel-emojis';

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

  if (validGuildId) {
    if (!joinedGuildIds.includes(validGuildId)) {
      console.warn(
        `[discord] DISCORD_GUILD_ID (${validGuildId}) is not in joined servers [${joinedGuildIds.join(', ')}]. Falling back to global slash commands.`
      );
    } else {
      try {
        await rest.put(Routes.applicationGuildCommands(appId, validGuildId), { body });
        console.log(
          `[discord] Registered ${body.length} guild slash command(s) for guild ${validGuildId}`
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

  await rest.put(Routes.applicationCommands(appId), { body });
  console.log(`[discord] Registered ${body.length} global slash command(s) (appId=${appId})`);
}

async function bootstrap(): Promise<void> {
  // 1) Preload all pixel art PNG sprites into RAM once (< 1.5MB total)
  const sprites = loadSpriteLibrary();
  console.log(`[assets] Loaded ${Object.keys(sprites).length} pixel art sprites into memory`);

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

  const client = new Client({
    intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
  });

  client.once(Events.ClientReady, async (readyClient) => {
    const appId = readyClient.application?.id ?? readyClient.user.id;
    const joinedGuildIds = Array.from(readyClient.guilds.cache.keys());
    console.log(
      `[discord] Logged in as ${readyClient.user.tag} (appId=${appId}, servers=${joinedGuildIds.length})`
    );

    // Upload/sync custom 64x64 pixel art Application Emojis (used across ALL buttons, select menus, embeds)
    await syncApplicationPixelEmojis(readyClient);

    try {
      await registerSlashCommands(token, appId, joinedGuildIds);
    } catch (err) {
      console.error('[discord] Failed registering slash commands:', err);
    }
  });

  client.on(Events.InteractionCreate, async (interaction) => {
    try {
      if (interaction.isChatInputCommand()) {
        await sessions.handleSlashCommand(interaction);
      } else if (interaction.isButton() || interaction.isStringSelectMenu()) {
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
