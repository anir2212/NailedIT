import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { toast } from "sonner";
import { Ruler, Smartphone, Trash2 } from "lucide-react";
import PageShell from "@/components/layout/PageShell";
import AccountNav from "./AccountNav";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { useAccount, type Profile } from "@/store/account";
import { useCart } from "@/store/cart";
import { useConfigurator } from "@/store/configurator";
import { isBackendConfigured, supabase } from "@/lib/supabase";
import { FINGERS } from "@/types/nails";

const SignIn = () => {
  const [email, setEmail] = useState("");
  const [userEmail, setUserEmail] = useState<string | null>(null);

  useEffect(() => {
    if (!supabase) return;
    supabase.auth.getUser().then(({ data }) => setUserEmail(data.user?.email ?? null));
    const { data } = supabase.auth.onAuthStateChange((_e, session) => setUserEmail(session?.user.email ?? null));
    return () => data.subscription.unsubscribe();
  }, []);

  if (!isBackendConfigured || !supabase) {
    return (
      <div className="glass-card rounded-3xl p-6 flex gap-3 items-start">
        <Smartphone className="w-5 h-5 text-primary shrink-0 mt-0.5" />
        <p className="font-body text-sm">
          Your profile, sizes, designs and orders are saved <strong>on this device</strong>. Sign-in across devices
          arrives when our accounts service goes live.
        </p>
      </div>
    );
  }

  if (userEmail) {
    return (
      <div className="glass-card rounded-3xl p-6 flex flex-wrap gap-3 items-center justify-between">
        <p className="font-body text-sm">
          Signed in as <strong>{userEmail}</strong>
        </p>
        <button onClick={() => supabase.auth.signOut()} className="text-sm font-body font-semibold text-primary underline">
          Sign out
        </button>
      </div>
    );
  }

  const sendLink = async () => {
    const { error } = await supabase.auth.signInWithOtp({
      email,
      options: { emailRedirectTo: `${window.location.origin}/account` },
    });
    if (error) toast.error(error.message);
    else toast.success("Check your email for a sign-in link.");
  };

  return (
    <div className="glass-card rounded-3xl p-6 space-y-4">
      <h2 className="font-display text-2xl font-bold">Sign in</h2>
      <div className="flex flex-col sm:flex-row gap-3">
        <Input type="email" placeholder="you@example.com" value={email} onChange={(e) => setEmail(e.target.value)} />
        <button onClick={sendLink} className="gradient-coral text-primary-foreground font-body font-semibold px-6 py-2 rounded-full whitespace-nowrap">
          Email me a link
        </button>
      </div>
      <button
        onClick={() =>
          supabase.auth.signInWithOAuth({ provider: "google", options: { redirectTo: `${window.location.origin}/account` } })
        }
        className="w-full border-2 border-border font-body font-semibold py-2.5 rounded-full hover:border-primary/40"
      >
        Continue with Google
      </button>
    </div>
  );
};

const profileFields: { id: keyof Profile; label: string; type?: string }[] = [
  { id: "name", label: "Full name" },
  { id: "email", label: "Email", type: "email" },
  { id: "phone", label: "Mobile", type: "tel" },
  { id: "line1", label: "Address" },
  { id: "line2", label: "Address line 2" },
  { id: "postalCode", label: "Postal code" },
];

const AccountPage = () => {
  const { profile, sizingProfile, updateProfile, deleteAllData } = useAccount();
  const clearCart = useCart((s) => s.clear);
  const startNewSet = useConfigurator((s) => s.startNewSet);

  const deleteEverything = () => {
    deleteAllData();
    clearCart();
    startNewSet();
    toast.success("All your data on this device has been deleted.");
  };

  return (
    <PageShell eyebrow="Account" title="Your account" width="default">
      <AccountNav />
      <div className="space-y-6">
        <SignIn />

        <div className="glass-card rounded-3xl p-6 space-y-4">
          <h2 className="font-display text-2xl font-bold">Delivery details</h2>
          <div className="grid sm:grid-cols-2 gap-4">
            {profileFields.map((f) => (
              <div key={f.id} className="space-y-1.5">
                <Label htmlFor={`p-${f.id}`}>{f.label}</Label>
                <Input
                  id={`p-${f.id}`}
                  type={f.type ?? "text"}
                  value={String(profile[f.id] ?? "")}
                  onChange={(e) => updateProfile({ [f.id]: e.target.value })}
                />
              </div>
            ))}
          </div>
          <label className="flex items-center gap-3 font-body text-sm">
            <Switch checked={profile.marketingConsent} onCheckedChange={(v) => updateProfile({ marketingConsent: v })} />
            Email me new designs and reorder reminders (optional)
          </label>
        </div>

        <div className="glass-card rounded-3xl p-6 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="font-display text-2xl font-bold">My sizes</h2>
            <Link to="/size" className="inline-flex items-center gap-2 text-sm font-body font-semibold text-primary">
              <Ruler className="w-4 h-4" /> {sizingProfile ? "Re-measure" : "Measure now"}
            </Link>
          </div>
          {sizingProfile ? (
            <table className="w-full text-sm font-body">
              <thead>
                <tr className="text-left text-muted-foreground">
                  <th className="py-1 font-medium">Hand</th>
                  {FINGERS.map((f) => (
                    <th key={f} className="py-1 font-medium">{f}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {(["left", "right"] as const).map((h) => (
                  <tr key={h} className="border-t border-border/40">
                    <td className="py-2 capitalize">{h}</td>
                    {FINGERS.map((f) => (
                      <td key={f} className="py-2 font-semibold">{sizingProfile[h][f] || "–"}</td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          ) : (
            <p className="text-sm text-muted-foreground font-body">No saved sizes yet.</p>
          )}
        </div>

        <div className="glass-card rounded-3xl p-6 space-y-3">
          <h2 className="font-display text-2xl font-bold">Your data</h2>
          <p className="text-sm text-muted-foreground font-body">
            Delete your profile, sizes, saved designs, bag and order history from this device. See our{" "}
            <Link to="/privacy" className="text-primary underline">privacy notice</Link>.
          </p>
          <AlertDialog>
            <AlertDialogTrigger asChild>
              <button className="inline-flex items-center gap-2 text-sm font-body font-semibold text-destructive border-2 border-destructive/40 px-5 py-2 rounded-full hover:bg-destructive/5">
                <Trash2 className="w-4 h-4" /> Delete my data
              </button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Delete all your data?</AlertDialogTitle>
                <AlertDialogDescription>
                  This removes your profile, sizes, saved designs, bag and order history from this device. It can't be undone.
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel>Keep my data</AlertDialogCancel>
                <AlertDialogAction onClick={deleteEverything} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
                  Delete everything
                </AlertDialogAction>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </div>
    </PageShell>
  );
};

export default AccountPage;
