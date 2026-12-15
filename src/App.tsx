import { lazy, Suspense, useEffect } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Route, Routes, useLocation } from "react-router-dom";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { Toaster } from "@/components/ui/toaster";
import { TooltipProvider } from "@/components/ui/tooltip";
import SiteHeader from "@/components/layout/SiteHeader";
import SiteFooter from "@/components/layout/SiteFooter";
import { track } from "@/lib/analytics";
import Index from "./pages/Index.tsx";
import NotFound from "./pages/NotFound.tsx";

// Route-level code splitting keeps the camera/vision code out of the home page bundle.
const DesignDetail = lazy(() => import("./pages/DesignDetail.tsx"));
const SizePage = lazy(() => import("./pages/SizePage.tsx"));
const TryOnPage = lazy(() => import("./pages/TryOnPage.tsx"));
const CartPage = lazy(() => import("./pages/CartPage.tsx"));
const CheckoutSuccessPage = lazy(() => import("./pages/CheckoutSuccessPage.tsx"));
const AccountPage = lazy(() => import("./pages/account/AccountPage.tsx"));
const MyDesignsPage = lazy(() => import("./pages/account/MyDesignsPage.tsx"));
const OrdersPage = lazy(() => import("./pages/account/OrdersPage.tsx"));
const OrderDetailPage = lazy(() => import("./pages/account/OrderDetailPage.tsx"));
const AdminPage = lazy(() => import("./pages/admin/AdminPage.tsx"));
const SpecSheetPage = lazy(() => import("./pages/admin/SpecSheetPage.tsx"));
const FitGuaranteePage = lazy(() => import("./pages/info/FitGuaranteePage.tsx"));
const AftercarePage = lazy(() => import("./pages/info/AftercarePage.tsx"));
const PrivacyPage = lazy(() => import("./pages/info/PrivacyPage.tsx"));
const NailPaintLab = lazy(() => import("./pages/lab/NailPaintLab.tsx"));
const CurvedNailLab = lazy(() => import("./pages/lab/CurvedNailLab.tsx"));
const NailTryOnLab = lazy(() => import("./pages/lab/NailTryOnLab.tsx"));
const NailMaskLab = lazy(() => import("./pages/lab/NailMaskLab.tsx"));

const queryClient = new QueryClient();

const RouteEffects = () => {
  const { pathname, hash } = useLocation();
  useEffect(() => {
    if (!hash) window.scrollTo({ top: 0 });
    track("$pageview", { path: pathname });
  }, [pathname, hash]);
  return null;
};

const Loading = () => (
  <div className="min-h-[60vh] flex items-center justify-center text-muted-foreground font-body">Loading…</div>
);

const App = () => (
  <QueryClientProvider client={queryClient}>
    <TooltipProvider>
      <Toaster />
      <Sonner />
      <BrowserRouter basename={import.meta.env.BASE_URL.replace(/\/$/, "")}>
        <RouteEffects />
        <SiteHeader />
        <Suspense fallback={<Loading />}>
          <Routes>
            <Route path="/" element={<Index />} />
            <Route path="/design/:slug" element={<DesignDetail />} />
            <Route path="/size" element={<SizePage />} />
            <Route path="/try-on" element={<TryOnPage />} />
            <Route path="/cart" element={<CartPage />} />
            <Route path="/checkout/success" element={<CheckoutSuccessPage />} />
            <Route path="/account" element={<AccountPage />} />
            <Route path="/account/designs" element={<MyDesignsPage />} />
            <Route path="/account/orders" element={<OrdersPage />} />
            <Route path="/account/orders/:id" element={<OrderDetailPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/admin/orders/:id/spec" element={<SpecSheetPage />} />
            <Route path="/fit-guarantee" element={<FitGuaranteePage />} />
            <Route path="/aftercare" element={<AftercarePage />} />
            <Route path="/privacy" element={<PrivacyPage />} />
            <Route path="/lab/paint" element={<NailPaintLab />} />
            <Route path="/lab/curved" element={<CurvedNailLab />} />
            <Route path="/lab/try-on" element={<NailTryOnLab />} />
            <Route path="/lab/masks" element={<NailMaskLab />} />
            {/* ADD ALL CUSTOM ROUTES ABOVE THE CATCH-ALL "*" ROUTE */}
            <Route path="*" element={<NotFound />} />
          </Routes>
        </Suspense>
        <SiteFooter />
      </BrowserRouter>
    </TooltipProvider>
  </QueryClientProvider>
);

export default App;
