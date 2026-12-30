import 'dotenv/config';
import { REST, Routes } from 'discord.js';
import { ALL_COMMANDS } from './bot/commands';

async function main(): Promise<void> {
  const token = process.env.DISCORD_TOKEN?.trim();
  const clientId = process.env.DISCORD_CLIENT_ID?.trim();
  const guildId = process.env.DISCORD_GUILD_ID?.trim();

  if (!token || !clientId) {
    console.error('Missing DISCORD_TOKEN or DISCORD_CLIENT_ID in environment.');
    process.exit(1);
  }

  const rest = new REST({ version: '10' }).setToken(token);
  const body = ALL_COMMANDS.map((c) => c.toJSON());

  if (guildId) {
    await rest.put(Routes.applicationGuildCommands(clientId, guildId), { body });
    console.log(`Registered ${body.length} guild command(s) to guild ${guildId}.`);
  } else {
    await rest.put(Routes.applicationCommands(clientId), { body });
    console.log(`Registered ${body.length} global command(s).`);
  }
}

main().catch((err) => {
  console.error('Command registration failed:', err);
  process.exit(1);
});
