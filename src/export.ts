import { strToU8, zip } from "fflate";
import { javadoc, lineOf } from "./core/javadoc.ts";
import type { Library, Namespace, Symbol } from "./core/library.ts";
import type { Unpicker } from "./core/unpick.ts";
import { Decompiler } from "./decompiler.ts";
import type { Source } from "./decompiler.worker.ts";
import { documentation, namespaceLabels, otherNamespace, resolveToken } from "./ui/names.ts";

const buildScript = (feather: string) => `// Minecraft 1.8.9, decompiled for reading and searching
// Open this folder in IntelliJ IDEA. The other names are in the Javadoc, so Find in Files works with both
plugins {
    java
}

repositories {
    mavenCentral()
    maven("https://libraries.minecraft.net")
    maven("https://maven.ornithemc.net/releases")
}

dependencies {
    compileOnly("net.ornithemc:feather-gen2:${feather}:constants")
    implementation("com.google.code.gson:gson:2.2.4")
    implementation("com.google.guava:guava:17.0")
    implementation("com.ibm.icu:icu4j-core-mojang:51.2")
    implementation("com.mojang:authlib:1.5.21")
    implementation("com.mojang:netty:1.8.8")
    implementation("com.mojang:realms:1.7.59")
    implementation("com.paulscode:codecjorbis:20101023")
    implementation("com.paulscode:codecwav:20101023")
    implementation("com.paulscode:libraryjavasound:20101123")
    implementation("com.paulscode:librarylwjglopenal:20100824")
    implementation("com.paulscode:soundsystem:20120107")
    implementation("commons-codec:commons-codec:1.9")
    implementation("commons-io:commons-io:2.4")
    implementation("commons-logging:commons-logging:1.1.3")
    implementation("io.netty:netty-all:4.0.23.Final")
    implementation("net.java.dev.jna:jna:3.4.0")
    implementation("net.java.dev.jna:platform:3.4.0")
    implementation("net.java.jinput:jinput:2.0.5")
    implementation("net.java.jutils:jutils:1.0.0")
    implementation("net.sf.jopt-simple:jopt-simple:4.6")
    implementation("org.apache.commons:commons-compress:1.8.1")
    implementation("org.apache.commons:commons-lang3:3.3.2")
    implementation("org.apache.httpcomponents:httpclient:4.3.3")
    implementation("org.apache.httpcomponents:httpcore:4.3.2")
    implementation("org.apache.logging.log4j:log4j-api:2.0-beta9")
    implementation("org.apache.logging.log4j:log4j-core:2.0-beta9")
    implementation("org.lwjgl.lwjgl:lwjgl:2.9.4-nightly-20150209")
    implementation("org.lwjgl.lwjgl:lwjgl_util:2.9.4-nightly-20150209")
    implementation("oshi-project:oshi-core:1.1")
    implementation("tv.twitch:twitch:6.5")
}
`;

const wrapper = `distributionBase=GRADLE_USER_HOME
distributionPath=wrapper/dists
distributionUrl=https\\://services.gradle.org/distributions/gradle-9.9.1-bin.zip
zipStoreBase=GRADLE_USER_HOME
zipStorePath=wrapper/dists
`;

function describe(library: Library, namespace: Namespace, symbol: Symbol): string {
  const other = otherNamespace(namespace);
  const { name, stable } = symbol[other];
  const doc = documentation(library, namespace, symbol);
  if (name === symbol[namespace].name) return doc;
  const known = symbol.kind === "class" ? name.replaceAll("/", ".") : other === "mcp" && stable !== name ? `${name} (${stable})` : name;
  const line = `${namespaceLabels[other]}: ${known}`;
  return doc ? `${line}\n<p>${doc}` : line;
}

function annotate(library: Library, namespace: Namespace, { code, tokens }: Source): string {
  const docs = new Map<number, string>();
  for (const token of tokens) {
    const symbol = token.declaration && resolveToken(library, namespace, token);
    if (!symbol || symbol.obf[0] === "<" || library.isOverride(symbol.id)) continue;
    const doc = describe(library, namespace, symbol);
    if (doc) docs.set(lineOf(code, token.start), doc);
  }
  const comments = javadoc(code, docs);
  return code
    .split("\n")
    .flatMap((line, index) => [...(comments.get(index) ?? []), line])
    .join("\n");
}

export async function exportProject(
  library: Library,
  unpicker: Unpicker,
  feather: string,
  namespace: Namespace,
  onProgress: (fraction: number) => void,
): Promise<Blob> {
  const root = `minecraft-1.8.9-${namespace}`;
  const files: Record<string, Uint8Array> = {
    [`${root}/build.gradle.kts`]: strToU8(buildScript(feather)),
    [`${root}/settings.gradle.kts`]: strToU8(`rootProject.name = "${root}"\n`),
    [`${root}/gradle/wrapper/gradle-wrapper.properties`]: strToU8(wrapper),
  };
  const names = library.topLevelClasses().map((symbol) => symbol[namespace].name);
  const waiting = [...names];
  const decompilers = Array.from({ length: Math.max(1, Math.min(6, navigator.hardwareConcurrency - 2)) }, () => new Decompiler(library, unpicker));
  try {
    await Promise.all(
      decompilers.map(async (decompiler) => {
        for (let name = waiting.pop(); name; name = waiting.pop()) {
          files[`${root}/src/main/java/${name}.java`] = strToU8(annotate(library, namespace, await decompiler.decompile(namespace, name)));
          onProgress((Object.keys(files).length - 3) / names.length);
        }
      }),
    );
  } finally {
    decompilers.forEach((decompiler) => decompiler.close());
  }
  return new Promise((resolve, reject) =>
    zip(files, (error, data) => (error ? reject(error) : resolve(new Blob([data as Uint8Array<ArrayBuffer>], { type: "application/zip" })))),
  );
}
