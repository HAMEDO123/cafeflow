"use client";

import { Search } from "@/components/ui/icons";
import { useState, type ReactNode } from "react";
import {
  Badge,
  Button,
  Card,
  CardBody,
  Chip,
  Dialog,
  Input,
  LocaleToggle,
  Money,
  PinPad,
  QuantityStepper,
  Sheet,
  Spinner,
  Textarea,
  useToast,
} from "@/components/ui";
import { useLocale } from "@/i18n/client";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="border-t border-line py-6">
      <h2 className="mb-4 text-[19px] font-bold">{title}</h2>
      {children}
    </section>
  );
}

const CHIPS = ["خيرات الخريف", "مشروبات القهوة الساخنة", "المثلجة", "فرابيه", "كيك"];

export function Showcase() {
  const toast = useToast();
  const { locale, dir } = useLocale();
  const [chip, setChip] = useState(0);
  const [qty, setQty] = useState(1);
  const [dialog, setDialog] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [side, setSide] = useState(false);
  const [pinError, setPinError] = useState<string | null>(null);

  return (
    <main className="mx-auto max-w-[1180px] px-4 pb-24 pt-4">
      <div className="mb-2 flex items-start justify-between gap-3">
        <div>
          <h1 className="text-[clamp(26px,6vw,38px)] font-bold leading-tight">UI primitives</h1>
          <p className="mt-1 text-sm text-ink-2">
            src/components/ui · locale <b>{locale}</b> · dir <b>{dir}</b>
          </p>
        </div>
        <LocaleToggle />
      </div>

      <Section title="Button">
        <div className="flex flex-wrap items-center gap-3">
          <Button>Primary</Button>
          <Button variant="secondary">Secondary</Button>
          <Button variant="ghost">Ghost</Button>
          <Button variant="danger">Danger</Button>
          <Button variant="season">Season</Button>
          <Button variant="light">Light</Button>
          <Button loading>Loading</Button>
          <Button disabled>Disabled</Button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <Button size="sm">sm</Button>
          <Button size="md">md</Button>
          <Button size="lg">lg · 52px</Button>
          <Button size="xl">xl · POS</Button>
          <Button size="icon" variant="secondary" aria-label="Search">
            <Search className="size-5" />
          </Button>
        </div>
      </Section>

      <Section title="Chip">
        <div className="no-scrollbar -mx-4 flex gap-2 overflow-x-auto px-4">
          {CHIPS.map((label, i) => (
            <Chip key={label} active={chip === i} tone={i === 0 ? "season" : "default"} onClick={() => setChip(i)}>
              {label}
            </Chip>
          ))}
        </div>
      </Section>

      <Section title="Card · Badge · Money">
        <div className="grid grid-cols-2 gap-2.5 min-[700px]:grid-cols-3 min-[1000px]:grid-cols-4">
          {[
            { name: "هوت ماكاديميا لاتيه", price: 3900, from: true, tags: [["season", "موسمي"]] },
            { name: "كرواسون لوز", price: 2500, from: false, tags: [["tag", "كيتو"], ["tag", "خالي من الجلوتين"]] },
          ].map((p) => (
            <Card key={p.name} interactive className="flex flex-col">
              <div className="aspect-square bg-white" />
              <div className="flex flex-1 flex-col gap-1 px-2.5 pb-2.5 pt-2">
                <p className="line-clamp-2 text-sm font-bold">{p.name}</p>
                <div className="flex gap-1">
                  {p.tags.map(([tone, label]) => (
                    <Badge key={label} tone={tone as "season" | "tag"}>
                      {label}
                    </Badge>
                  ))}
                </div>
                <div className="mt-auto flex items-center justify-between gap-1.5">
                  <Money fils={p.price} from={p.from} className="text-sm font-bold text-price" />
                  <span className="flex size-[30px] items-center justify-center rounded-full bg-action text-xl font-bold">+</span>
                </div>
              </div>
            </Card>
          ))}
          <Card>
            <CardBody className="flex flex-col gap-2">
              <Badge tone="neutral" size="md">neutral</Badge>
              <Badge tone="success" size="md">paid</Badge>
              <Badge tone="warning" size="md">pending</Badge>
              <Badge tone="danger" size="md">cancelled</Badge>
              <Badge tone="info" size="md">ready</Badge>
            </CardBody>
          </Card>
          <Card>
            <CardBody className="flex flex-col gap-1 text-sm">
              <Money fils={3500} />
              <Money fils={3500} from />
              <Money fils={259} decimals={3} />
              <Money fils={125000} className="text-xl font-bold" />
            </CardBody>
          </Card>
        </div>
      </Section>

      <Section title="Input · Textarea · QuantityStepper">
        <div className="grid max-w-md gap-4">
          <Input placeholder="ابحث عن صنف…" start={<Search className="size-4" />} aria-label="Search" />
          <Input label="Email" type="email" hint="owner@cafeflow.local" dir="ltr" />
          <Input label="With error" defaultValue="abc" error="This field is invalid" />
          <Textarea label="Note" placeholder="مثلًا: بدون سكر" />
          <QuantityStepper value={qty} onChange={setQty} />
        </div>
      </Section>

      <Section title="Dialog · Sheet · Toast">
        <div className="flex flex-wrap gap-3">
          <Button variant="secondary" onClick={() => setDialog(true)}>Dialog (center)</Button>
          <Button variant="secondary" onClick={() => setSheet(true)}>Sheet (auto)</Button>
          <Button variant="secondary" onClick={() => setSide(true)}>Side panel</Button>
          <Button variant="secondary" onClick={() => toast.success("تمت الإضافة للسلة")}>Toast success</Button>
          <Button variant="secondary" onClick={() => toast.error({ title: "Wrong PIN", description: "Try again" })}>Toast error</Button>
          <Button variant="secondary" onClick={() => toast.info("New QR order · table 4")}>Toast info</Button>
        </div>
        <Dialog
          open={dialog}
          onClose={() => setDialog(false)}
          title="Close shift?"
          description="Counted cash will be compared to expected cash."
          footer={
            <>
              <Button variant="secondary" size="lg" className="flex-1" onClick={() => setDialog(false)}>Cancel</Button>
              <Button size="lg" className="flex-1" onClick={() => setDialog(false)}>Confirm</Button>
            </>
          }
        >
          <p className="text-ink-2">Dialog body.</p>
        </Dialog>
        <Sheet
          open={sheet}
          onClose={() => setSheet(false)}
          title="هوت ماكاديميا لاتيه"
          footer={
            <>
              <QuantityStepper value={qty} onChange={setQty} />
              <Button size="lg" className="flex-1" onClick={() => setSheet(false)}>
                أضف للسلة · <Money fils={3900 * qty} />
              </Button>
            </>
          }
        >
          <div className="space-y-2">
            {Array.from({ length: 12 }, (_, i) => (
              <div key={i} className="flex min-h-[46px] items-center rounded-control border border-line px-3">Option {i + 1}</div>
            ))}
          </div>
        </Sheet>
        <Dialog open={side} onClose={() => setSide(false)} placement="side" title="Order #12">
          <p className="text-ink-2">Side panel for POS order details.</p>
        </Dialog>
      </Section>

      <Section title="PinPad · Spinner">
        <div className="flex flex-wrap items-start gap-10">
          <PinPad
            error={pinError}
            onComplete={async (pin) => {
              await new Promise((r) => setTimeout(r, 400));
              if (pin === "1357") {
                setPinError(null);
                toast.success("PIN ok");
                return false;
              }
              setPinError("الرمز غير صحيح · try 1357");
              return false;
            }}
          />
          <div className="flex items-center gap-3 text-ink-2">
            <Spinner /> <Spinner className="size-6" /> <Spinner className="size-8 text-action" label="Loading" />
          </div>
        </div>
      </Section>
    </main>
  );
}
