# feather-search

Minecraft 1.8.9 source in [Feather](https://github.com/OrnitheMC/feather) names, for people writing [Ornithe](https://ornithemc.net) mods who still think in MCP.

To edit, build, or run the game, use [feather-919](https://github.com/DirectivesMods/feather-919).

**[directivesmods.github.io/feather-search](https://directivesmods.github.io/feather-search/)**

![Searching for thePlayer, with each result's Feather and MCP names side by side](.github/search.png)

- **Search** by Feather, MCP or SRG name, or put text in quotes to find it in the code.
- **Read** any class in Feather or MCP names. Click a name to see where it's declared and what uses it.
- **Constants** get names, ie: `770` reads `GL11.GL_SRC_ALPHA`. Hover for the number.
- **Copy** Mixin targets and access widener lines straight into your mod.
- **Download** the whole game as an IntelliJ project, with the MCP names in its Javadoc. It's for reading and searching, so it doesn't build.

## Where the code comes from

There's no Minecraft code in this repository. Your browser downloads the game from Mojang and the names from Ornithe and Forge, then decompiles each class as you open it.

## Run it yourself

```
npm install
npm run dev
```

## Credits

- [Feather](https://github.com/OrnitheMC/feather) and Calamus by OrnitheMC
- MCP names by the Mod Coder Pack team and MCPBot's contributors
- [Vineflower](https://github.com/Vineflower/vineflower) through [@run-slicer/vf](https://www.npmjs.com/package/@run-slicer/vf)
- [JetBrains Mono](https://www.jetbrains.com/lp/mono/) and [fflate](https://github.com/101arrowz/fflate)
- Inspired by [mcsrc](https://github.com/FabricMC/mcsrc) and [MCP-919](https://github.com/Marcelektro/MCP-919)

Everything the site ships is listed with its license in [licenses.txt](https://directivesmods.github.io/feather-search/licenses.txt).

Not affiliated with Mojang or Microsoft.
