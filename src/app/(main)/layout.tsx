import { PulseShell } from "@/components/pulse-shell";

export default function MainLayout({ children }: { children: React.ReactNode }) {
  return <PulseShell>{children}</PulseShell>;
}
