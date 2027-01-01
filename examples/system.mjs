// A real adapter. Run with envfold machine --adapter ./examples/system.mjs
import os from "node:os";
export default function observe(target) {
  return {
    schema: "envfold/source/1",
    context: target,
    nodes: [
      { id: "os", role: "system", label: os.platform(), state: os.arch() },
      {
        id: "cpu",
        role: "processor",
        label: "CPU",
        state: { cores: os.cpus().length, load: os.loadavg() },
      },
      {
        id: "memory",
        role: "sensor",
        label: "Free RAM",
        state: { MiB: Math.round(os.freemem() / 1048576) },
      },
      {
        id: "uptime",
        role: "timer",
        label: "Uptime",
        state: Math.round(os.uptime()) + "s",
      },
    ],
  };
}
