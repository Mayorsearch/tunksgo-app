import React, { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  TextInput,
  ScrollView,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { COLORS, FONTS, RADIUS, SHADOW } from '../theme';
import { TunksGoLogo } from '../components/TunksGoLogo';
import { OnboardingIllustration } from '../components/OnboardingIllustration';
import { api, getApiUrl, setServerUrlOverride } from '../services/api';
import { useApp, UserMode } from '../context/AppContext';
import { useGooglePkceAuth } from '../services/googleAuth';
import { signInWithGoogleNative } from '../services/googleNativeSignIn';
import {
  CountryOption,
  DEFAULT_COUNTRY,
  isValidPhoneForCountry,
  normalizePhoneInput,
  SUPPORTED_COUNTRIES,
} from '../config/country';

const SLIDES = [
  {
    titlePrefix: 'Your city,\n',
    titleAccent: 'your way.',
    desc: 'Fast. Safe. Affordable.',
    icon: 'car-sport' as const,
  },
  {
    titlePrefix: 'One App.\n',
    titleAccent: 'Two Modes.',
    desc: 'Switch seamlessly between Passenger and Driver modes anytime.',
    icon: 'swap-horizontal' as const,
  },
  {
    titlePrefix: 'Safe, Verified\n',
    titleAccent: '& Transparent.',
    desc: 'Every driver is verified and every trip includes live tracking & 24/7 support.',
    icon: 'shield-checkmark' as const,
  },
];

export function OnboardingScreen() {
  const { setAuthSession, loginWithGooglePkce, loginWithGoogleIdToken, enterGuestMode } = useApp();
  const googleAuth = useGooglePkceAuth();
  const guestEnabled = process.env.EXPO_PUBLIC_ENABLE_GUEST_MODE !== 'false';
  const [step, setStep] = useState<'onboarding' | 'role' | 'auth'>('onboarding');
  const [slideIdx, setSlideIdx] = useState(0);
  const [selectedRole, setSelectedRole] = useState<UserMode>('passenger');
  const [isLogin, setIsLogin] = useState(false);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [selectedCountry, setSelectedCountry] = useState<CountryOption>(DEFAULT_COUNTRY);
  const [showCountryPicker, setShowCountryPicker] = useState(false);
  const [phone, setPhone] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [googleLoading, setGoogleLoading] = useState(false);
  const googleInFlight = React.useRef(false);
  const [error, setError] = useState('');

  // Demo OTP state (pending real SMS OTP API)
  const [otpRequested, setOtpRequested] = useState(false);
  const [demoOtpBanner, setDemoOtpBanner] = useState('');
  const [otpInput, setOtpInput] = useState('');
  const [otpVerified, setOtpVerified] = useState(false);
  const [showServerCfg, setShowServerCfg] = useState(false);
  const [serverUrlInput, setServerUrlInput] = useState(() => getApiUrl());
  const [serverUrlSaved, setServerUrlSaved] = useState('');

  // Web-only: complete browser PKCE flow
  React.useEffect(() => {
    if (Platform.OS !== 'web') return;
    const resp = googleAuth.response;
    if (resp?.type === 'success' && resp.params?.code && googleAuth.request?.codeVerifier) {
      setGoogleLoading(true);
      setError('');
      loginWithGooglePkce({
        code: resp.params.code,
        code_verifier: googleAuth.request.codeVerifier,
        redirect_uri: googleAuth.redirectUri,
        initial_mode: selectedRole,
      })
        .catch((err: any) => setError(err.message || 'Google sign-in failed'))
        .finally(() => setGoogleLoading(false));
    } else if (resp?.type === 'error') {
      setError(resp.error?.message || 'Google sign-in failed. Please try again.');
    }
  }, [googleAuth.response]);

  const handleGooglePress = async () => {
    if (googleInFlight.current) return;
    setError('');

    if (Platform.OS === 'web') {
      if (!googleAuth.configured) {
        setError('Google Sign-In is not configured for web yet.');
        return;
      }
      await googleAuth.promptAsync();
      return;
    }

    googleInFlight.current = true;
    setGoogleLoading(true);
    try {
      const outcome = await signInWithGoogleNative();
      if (outcome.status === 'cancelled') return; // customer closed the account chooser: no error
      if (outcome.status === 'error') {
        setError(outcome.message);
        return;
      }
      await loginWithGoogleIdToken({ id_token: outcome.idToken, initial_mode: selectedRole });
    } catch (err: any) {
      setError(err?.message || 'Google sign-in failed. Please try again.');
    } finally {
      googleInFlight.current = false;
      setGoogleLoading(false);
    }
  };

  const handleRequestDemoOtp = async () => {
    setError('');
    if (!isValidPhoneForCountry(selectedCountry.callingCode, phone)) {
      setError(
        selectedCountry.callingCode === '+220'
          ? 'Enter a valid 7-digit Gambian phone number (e.g. 7012345).'
          : 'Enter a valid international phone number.'
      );
      return;
    }
    const normalized = normalizePhoneInput(selectedCountry.callingCode, phone);
    try {
      const res = await api('/api/auth/demo-otp/request', {
        method: 'POST',
        body: { phone: normalized },
      });
      setOtpRequested(true);
      setOtpVerified(false);
      setDemoOtpBanner(`Demo OTP (SMS API pending): ${res.demo_code}`);
    } catch {
      const localCode = String(Math.floor(100000 + Math.random() * 900000));
      setOtpRequested(true);
      setOtpVerified(false);
      setDemoOtpBanner(`Demo OTP (Offline Local): ${localCode}`);
    }
  };

  const handleVerifyDemoOtp = async () => {
    setError('');
    if (otpInput.trim().length !== 6) {
      setError('Enter the 6-digit demo OTP code.');
      return;
    }
    const normalized = normalizePhoneInput(selectedCountry.callingCode, phone);
    try {
      await api('/api/auth/demo-otp/verify', {
        method: 'POST',
        body: { phone: normalized, code: otpInput.trim() },
      });
      setOtpVerified(true);
    } catch (err: any) {
      if (demoOtpBanner.includes(otpInput.trim())) {
        setOtpVerified(true);
      } else {
        setError(err.message || 'Invalid OTP code');
      }
    }
  };

  const handleSubmit = async () => {
    setError('');
    if (!isLogin) {
      if (!isValidPhoneForCountry(selectedCountry.callingCode, phone)) {
        setError(
          selectedCountry.callingCode === '+220'
            ? 'Enter a valid 7-digit Gambian phone number (e.g. 7012345).'
            : 'Enter a valid international phone number.'
        );
        return;
      }
    }
    setLoading(true);
    try {
      if (isLogin) {
        const normalizedIdent = identifier.includes('@')
          ? identifier.trim()
          : normalizePhoneInput(selectedCountry.callingCode, identifier);
        const res = await api('/api/auth/login', {
          method: 'POST',
          body: { identifier: normalizedIdent, password },
        });
        await setAuthSession(res);
      } else {
        const res = await api('/api/auth/register', {
          method: 'POST',
          body: {
            full_name: fullName,
            email,
            phone: normalizePhoneInput(selectedCountry.callingCode, phone),
            password,
            initial_mode: selectedRole,
          },
        });
        await setAuthSession(res);
      }
    } catch (err: any) {
      setError(err.message || 'Authentication failed');
    } finally {
      setLoading(false);
    }
  };

  if (step === 'onboarding') {
    const slide = SLIDES[slideIdx];
    return (
      <SafeAreaView style={styles.safe}>
        <ScrollView contentContainerStyle={styles.onboardContainer} showsVerticalScrollIndicator={false}>
          <View style={styles.brandHeader}>
            <TunksGoLogo size={46} stacked subtitle="" />
          </View>

          <View style={styles.heroCard}>
            <Text style={styles.heroTitle}>
              {slide.titlePrefix}
              <Text style={styles.heroTitleAccent}>{slide.titleAccent}</Text>
            </Text>
            <Text style={styles.heroDesc}>{slide.desc}</Text>

            <View style={{ width: '100%', marginTop: 18 }}>
              <OnboardingIllustration slide={slideIdx} />
            </View>

            <View style={styles.dots}>
              {SLIDES.map((_, i) => (
                <TouchableOpacity
                  key={i}
                  onPress={() => setSlideIdx(i)}
                  style={[styles.dot, i === slideIdx && styles.dotActive]}
                />
              ))}
            </View>
          </View>

          <View style={{ width: '100%', gap: 12 }}>
            <TouchableOpacity
              style={styles.primaryBtn}
              onPress={() => {
                if (slideIdx < SLIDES.length - 1) setSlideIdx(slideIdx + 1);
                else setStep('role');
              }}
            >
              <Text style={styles.primaryBtnText}>
                {slideIdx < SLIDES.length - 1 ? 'Get Started' : 'Choose Role'}
              </Text>
              <Ionicons name="arrow-forward" size={18} color="#fff" />
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.linkRow}
              onPress={() => {
                setIsLogin(true);
                setStep('auth');
              }}
            >
              <Text style={styles.mutedText}>Already have an account? </Text>
              <Text style={styles.linkText}>Log In</Text>
            </TouchableOpacity>

            {guestEnabled && (
              <View style={styles.guestLinksRow}>
                <TouchableOpacity onPress={() => enterGuestMode('passenger')} style={styles.guestLinkBtn}>
                  <Text style={styles.guestLinkText}>Passenger Guest</Text>
                </TouchableOpacity>
                <Text style={styles.mutedText}>•</Text>
                <TouchableOpacity onPress={() => enterGuestMode('driver')} style={styles.guestLinkBtn}>
                  <Text style={styles.guestLinkText}>Driver Guest</Text>
                </TouchableOpacity>
              </View>
            )}
          </View>
        </ScrollView>
      </SafeAreaView>
    );
  }

  if (step === 'role') {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.onboardContainer}>
          <View style={{ width: '100%' }}>
            <TouchableOpacity onPress={() => setStep('onboarding')} style={{ marginBottom: 18 }}>
              <Ionicons name="arrow-back" size={24} color={COLORS.text} />
            </TouchableOpacity>
            <Text style={styles.pageTitle}>Choose Your Role</Text>
            <Text style={styles.mutedText}>
              How would you like to start with TunksGo? You can switch anytime.
            </Text>
          </View>

          <View style={{ width: '100%', gap: 14 }}>
            <TouchableOpacity
              style={[styles.roleCard, selectedRole === 'passenger' && styles.roleCardActive]}
              onPress={() => setSelectedRole('passenger')}
            >
              <View style={styles.roleIcon}>
                <Ionicons name="person" size={26} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleTitle}>I'm a Passenger</Text>
                <Text style={styles.mutedText}>Book rides, track drivers & pay seamlessly</Text>
              </View>
              {selectedRole === 'passenger' && (
                <Ionicons name="checkmark-circle" size={24} color={COLORS.primary} />
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={[styles.roleCard, selectedRole === 'driver' && styles.roleCardActive]}
              onPress={() => setSelectedRole('driver')}
            >
              <View style={styles.roleIcon}>
                <Ionicons name="car-sport" size={26} color={COLORS.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.roleTitle}>I'm a Driver</Text>
                <Text style={styles.mutedText}>Verify your vehicle & start earning on your schedule</Text>
              </View>
              {selectedRole === 'driver' && (
                <Ionicons name="checkmark-circle" size={24} color={COLORS.primary} />
              )}
            </TouchableOpacity>
          </View>

          <TouchableOpacity
            style={styles.primaryBtn}
            onPress={() => {
              setIsLogin(false);
              setStep('auth');
            }}
          >
            <Text style={styles.primaryBtnText}>Continue</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={{ flex: 1 }}
      >
        <ScrollView contentContainerStyle={styles.authScroll} keyboardShouldPersistTaps="handled">
          <TouchableOpacity onPress={() => setStep('role')} style={{ marginBottom: 16 }}>
            <Ionicons name="arrow-back" size={24} color={COLORS.text} />
          </TouchableOpacity>

          <TunksGoLogo size={38} />
          <Text style={[styles.pageTitle, { marginTop: 22 }]}>
            {isLogin ? 'Welcome Back' : 'Create Your Account'}
          </Text>
          <Text style={[styles.mutedText, { marginBottom: 20 }]}>
            {isLogin
              ? 'Sign in with your email or phone number'
              : `Registering as ${selectedRole === 'driver' ? 'Driver' : 'Passenger'} (one account for both modes)`}
          </Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {!isLogin ? (
            <>
              <Text style={styles.inputLabel}>Full Name</Text>
              <TextInput
                style={styles.input}
                placeholder="e.g. Grace M."
                value={fullName}
                onChangeText={setFullName}
              />

              <Text style={styles.inputLabel}>Email Address</Text>
              <TextInput
                style={styles.input}
                placeholder="you@example.com"
                autoCapitalize="none"
                keyboardType="email-address"
                value={email}
                onChangeText={setEmail}
              />

              <Text style={styles.inputLabel}>Phone Number ({selectedCountry.name})</Text>
              <View style={styles.phoneRow}>
                <TouchableOpacity
                  style={styles.countrySelector}
                  onPress={() => setShowCountryPicker((v) => !v)}
                >
                  <Text style={styles.countrySelectorText}>
                    {selectedCountry.flag} {selectedCountry.callingCode}
                  </Text>
                  <Ionicons name="chevron-down" size={14} color={COLORS.textMuted} />
                </TouchableOpacity>
                <TextInput
                  style={[styles.input, { flex: 1 }]}
                  placeholder={selectedCountry.callingCode === '+220' ? '7012345' : 'Phone number'}
                  keyboardType="phone-pad"
                  value={phone}
                  onChangeText={setPhone}
                />
              </View>
              {showCountryPicker && (
                <View style={styles.countryDropdown}>
                  {SUPPORTED_COUNTRIES.map((c) => (
                    <TouchableOpacity
                      key={c.isoCode}
                      style={styles.countryOption}
                      onPress={() => {
                        setSelectedCountry(c);
                        setShowCountryPicker(false);
                      }}
                    >
                      <Text style={{ fontSize: 14, color: COLORS.text, fontWeight: '600' }}>
                        {c.flag} {c.name} ({c.callingCode})
                      </Text>
                    </TouchableOpacity>
                  ))}
                </View>
              )}

              {/* Demo Phone OTP Verification (Pending Live SMS API) */}
              <View style={styles.otpBox}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: COLORS.secondary }}>
                    {otpVerified ? '✓ Phone Verified (Demo OTP)' : 'Phone OTP Verification (Demo)'}
                  </Text>
                  {!otpVerified && (
                    <TouchableOpacity onPress={handleRequestDemoOtp}>
                      <Text style={{ fontSize: 12, fontWeight: '800', color: COLORS.primary }}>
                        {otpRequested ? 'Resend Code' : 'Send Demo OTP'}
                      </Text>
                    </TouchableOpacity>
                  )}
                </View>
                {demoOtpBanner ? (
                  <Text style={{ fontSize: 12, color: COLORS.text, marginTop: 4 }}>{demoOtpBanner}</Text>
                ) : null}
                {otpRequested && !otpVerified && (
                  <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
                    <TextInput
                      style={[styles.input, { flex: 1, backgroundColor: '#FFFFFF' }]}
                      placeholder="6-digit OTP"
                      keyboardType="numeric"
                      maxLength={6}
                      value={otpInput}
                      onChangeText={setOtpInput}
                    />
                    <TouchableOpacity
                      style={[styles.primaryBtn, { width: 96, paddingVertical: 11 }]}
                      onPress={handleVerifyDemoOtp}
                    >
                      <Text style={styles.primaryBtnText}>Verify</Text>
                    </TouchableOpacity>
                  </View>
                )}
              </View>
            </>
          ) : (
            <>
              <Text style={styles.inputLabel}>Email or Phone</Text>
              <TextInput
                style={styles.input}
                placeholder={`you@example.com or ${DEFAULT_COUNTRY.callingCode}7012345`}
                autoCapitalize="none"
                value={identifier}
                onChangeText={setIdentifier}
              />
            </>
          )}

          <Text style={styles.inputLabel}>Password</Text>
          <TextInput
            style={styles.input}
            placeholder="Minimum 6 characters"
            secureTextEntry
            value={password}
            onChangeText={setPassword}
          />

          <TouchableOpacity
            style={[styles.primaryBtn, { marginTop: 12 }]}
            onPress={handleSubmit}
            disabled={loading || googleLoading}
          >
            {loading ? (
              <ActivityIndicator color="#fff" />
            ) : (
              <Text style={styles.primaryBtnText}>{isLogin ? 'Sign In' : 'Create Account'}</Text>
            )}
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.googleBtn, { marginTop: 10 }, (loading || googleLoading) && { opacity: 0.7 }]}
            onPress={handleGooglePress}
            disabled={loading || googleLoading}
            accessibilityRole="button"
            accessibilityLabel="Continue with Google"
          >
            {googleLoading ? (
              <ActivityIndicator color={COLORS.primary} />
            ) : (
              <Ionicons name="logo-google" size={18} color={COLORS.text} />
            )}
            <Text style={styles.googleBtnText}>
              {googleLoading ? 'Signing in with Google…' : 'Continue with Google'}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            style={[styles.linkRow, { marginTop: 18 }]}
            onPress={() => {
              setError('');
              setIsLogin(!isLogin);
            }}
          >
            <Text style={styles.mutedText}>
              {isLogin ? "Don't have an account? " : 'Already have an account? '}
            </Text>
            <Text style={styles.linkText}>{isLogin ? 'Register' : 'Sign In'}</Text>
          </TouchableOpacity>

          {guestEnabled && (
            <View style={[styles.guestSection, { marginTop: 22 }]}>
              <Text style={styles.guestDividerText}>OR CONTINUE WITHOUT SIGN IN</Text>
              <View style={styles.guestRow}>
                <TouchableOpacity
                  style={styles.guestBtn}
                  onPress={() => enterGuestMode('passenger')}
                >
                  <Ionicons name="person-outline" size={16} color={COLORS.primary} />
                  <Text style={styles.guestBtnText}>Continue as Passenger (Guest)</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={styles.guestBtn}
                  onPress={() => enterGuestMode('driver')}
                >
                  <Ionicons name="car-sport-outline" size={16} color={COLORS.primary} />
                  <Text style={styles.guestBtnText}>Continue as Driver (Guest)</Text>
                </TouchableOpacity>
              </View>

              <TouchableOpacity
                style={{ alignSelf: 'center', marginTop: 14, paddingVertical: 4 }}
                onPress={() => {
                  setServerUrlInput(getApiUrl());
                  setServerUrlSaved('');
                  setShowServerCfg((v) => !v);
                }}
              >
                <Text style={{ fontSize: 12, color: COLORS.textMuted, fontWeight: '600' }}>
                  {showServerCfg ? 'Hide Test Server URL' : `Test Server: ${getApiUrl()}`}
                </Text>
              </TouchableOpacity>

              {showServerCfg && (
                <View style={{ marginTop: 8, gap: 8 }}>
                  <TextInput
                    style={styles.input}
                    placeholder="https://your-tunnel-or-api-url"
                    autoCapitalize="none"
                    autoCorrect={false}
                    value={serverUrlInput}
                    onChangeText={setServerUrlInput}
                  />
                  <View style={{ flexDirection: 'row', gap: 8 }}>
                    <TouchableOpacity
                      style={[styles.guestBtn, { flex: 1, justifyContent: 'center' }]}
                      onPress={async () => {
                        const applied = await setServerUrlOverride(serverUrlInput);
                        setServerUrlInput(applied);
                        setServerUrlSaved(`Saved: ${applied}`);
                      }}
                    >
                      <Text style={styles.guestBtnText}>Save URL</Text>
                    </TouchableOpacity>
                    <TouchableOpacity
                      style={[styles.guestBtn, { justifyContent: 'center' }]}
                      onPress={async () => {
                        const applied = await setServerUrlOverride(null);
                        setServerUrlInput(applied);
                        setServerUrlSaved(`Reset to ${applied}`);
                      }}
                    >
                      <Text style={[styles.guestBtnText, { color: COLORS.textMuted }]}>Reset</Text>
                    </TouchableOpacity>
                  </View>
                  {Boolean(serverUrlSaved) && (
                    <Text style={{ fontSize: 11, color: COLORS.success, textAlign: 'center' }}>
                      {serverUrlSaved}
                    </Text>
                  )}
                </View>
              )}
            </View>
          )}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: COLORS.background },
  onboardContainer: {
    flexGrow: 1,
    padding: 24,
    gap: 20,
    justifyContent: 'space-between',
    alignItems: 'center',
    width: '100%',
    maxWidth: 480,
    alignSelf: 'center',
  },
  brandHeader: {
    width: '100%',
    paddingTop: 4,
    alignItems: 'center',
  },
  heroCard: {
    width: '100%',
    alignItems: 'center',
  },
  secondaryOutlineBtn: {
    width: '100%',
    backgroundColor: COLORS.lightBg,
    paddingVertical: 15,
    borderRadius: RADIUS.md,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  secondaryOutlineText: { color: COLORS.text, fontSize: 15, fontWeight: '700' },
  guestLinksRow: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    paddingTop: 4,
  },
  guestLinkBtn: { paddingVertical: 6, paddingHorizontal: 4 },
  guestLinkText: { fontSize: 13, fontWeight: '600', color: COLORS.textMuted },
  iconCircle: {
    width: 108,
    height: 108,
    borderRadius: 54,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 22,
    ...SHADOW,
  },
  heroTitle: {
    fontSize: 31,
    fontWeight: '800',
    fontFamily: FONTS.extraBold,
    color: COLORS.text,
    textAlign: 'center',
    lineHeight: 37,
    letterSpacing: -0.6,
  },
  heroTitleAccent: {
    color: COLORS.primary,
  },
  heroDesc: {
    fontSize: 15,
    fontFamily: FONTS.medium,
    color: COLORS.textMuted,
    textAlign: 'center',
    marginTop: 8,
    lineHeight: 22,
    paddingHorizontal: 8,
  },
  dots: { flexDirection: 'row', gap: 8, marginTop: 22 },
  dot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#D6CBEF' },
  dotActive: { width: 24, backgroundColor: COLORS.primary },
  primaryBtn: {
    width: '100%',
    backgroundColor: COLORS.primary,
    paddingVertical: 16,
    borderRadius: RADIUS.md,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  primaryBtnText: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', fontFamily: FONTS.bold },
  linkRow: { flexDirection: 'row', justifyContent: 'center', alignItems: 'center', paddingVertical: 4 },
  mutedText: { color: COLORS.textMuted, fontSize: 14, fontFamily: FONTS.regular },
  linkText: { color: COLORS.primary, fontSize: 14, fontWeight: '700', fontFamily: FONTS.bold },
  pageTitle: { fontSize: 26, fontWeight: '800', fontFamily: FONTS.extraBold, color: COLORS.text, marginBottom: 6 },
  roleCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 14,
    padding: 18,
    borderRadius: RADIUS.lg,
    borderWidth: 1.5,
    borderColor: COLORS.border,
    backgroundColor: '#FFFFFF',
    ...SHADOW,
  },
  roleCardActive: {
    borderColor: COLORS.primary,
    backgroundColor: COLORS.lightBg,
  },
  roleIcon: {
    width: 50,
    height: 50,
    borderRadius: 14,
    backgroundColor: COLORS.lightBg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  roleTitle: { fontSize: 17, fontWeight: '700', fontFamily: FONTS.bold, color: COLORS.text, marginBottom: 2 },
  authScroll: { padding: 24 },
  inputLabel: { fontSize: 13, fontWeight: '600', color: COLORS.text, marginBottom: 6, marginTop: 10 },
  input: {
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    color: COLORS.text,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  errorBox: {
    backgroundColor: '#FEE2E2',
    padding: 12,
    borderRadius: RADIUS.sm,
    marginBottom: 10,
  },
  errorText: { color: '#991B1B', fontSize: 13, fontWeight: '600' },
  guestSection: {
    width: '100%',
    paddingTop: 10,
    borderTopWidth: 1,
    borderTopColor: COLORS.border,
    gap: 8,
  },
  guestDividerText: {
    fontSize: 11,
    fontWeight: '700',
    color: COLORS.textMuted,
    textAlign: 'center',
    letterSpacing: 0.6,
  },
  guestRow: { gap: 8 },
  guestBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
    paddingVertical: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.lightBg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  guestBtnText: { color: COLORS.primary, fontSize: 13, fontWeight: '700' },
  countryPill: {
    backgroundColor: COLORS.lightBg,
    paddingHorizontal: 12,
    paddingVertical: 5,
    borderRadius: RADIUS.pill,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  countryPillText: { fontSize: 12, fontWeight: '700', color: COLORS.secondary },
  phoneRow: { flexDirection: 'row', gap: 8, alignItems: 'center' },
  countrySelector: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: COLORS.lightBg,
    borderRadius: RADIUS.md,
    paddingHorizontal: 12,
    paddingVertical: 13,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  countrySelectorText: { fontSize: 14, fontWeight: '700', color: COLORS.text },
  countryDropdown: {
    backgroundColor: '#FFFFFF',
    borderRadius: RADIUS.md,
    borderWidth: 1,
    borderColor: COLORS.border,
    marginTop: 6,
  },
  countryOption: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
    borderBottomColor: COLORS.border,
  },
  otpBox: {
    marginTop: 10,
    padding: 12,
    borderRadius: RADIUS.md,
    backgroundColor: COLORS.lightBg,
    borderWidth: 1,
    borderColor: COLORS.border,
  },
  googleBtn: {
    width: '100%',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    backgroundColor: '#FFFFFF',
    paddingVertical: 14,
    borderRadius: RADIUS.md,
    borderWidth: 1.5,
    borderColor: COLORS.border,
  },
  googleBtnText: {
    color: COLORS.text,
    fontSize: 15,
    fontWeight: '700',
  },
});

