// Small Keychain helper. Secret bytes travel through stdin/stdout, never argv.
#include <Security/Security.h>
#include <CoreFoundation/CoreFoundation.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
int main(int argc,char **argv){
 if(argc!=3)return 2;
 CFMutableDictionaryRef q=CFDictionaryCreateMutable(NULL,0,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);
 CFStringRef account=CFStringCreateWithCString(NULL,argv[2],kCFStringEncodingUTF8);
 CFDictionarySetValue(q,kSecClass,kSecClassGenericPassword);CFDictionarySetValue(q,kSecAttrService,CFSTR("LuckSociety.MacRuntime"));CFDictionarySetValue(q,kSecAttrAccount,account);
 OSStatus status;
 if(strcmp(argv[1],"get")==0){
  CFDictionarySetValue(q,kSecReturnData,kCFBooleanTrue);CFDictionarySetValue(q,kSecMatchLimit,kSecMatchLimitOne);
  CFTypeRef item=NULL;status=SecItemCopyMatching(q,&item);
  if(status==errSecItemNotFound)return 44;if(status!=errSecSuccess){fprintf(stderr,"Keychain status %d\n",(int)status);return 3;}
  CFDataRef data=(CFDataRef)item;fwrite(CFDataGetBytePtr(data),1,CFDataGetLength(data),stdout);CFRelease(data);
 }else if(strcmp(argv[1],"set")==0){
  unsigned char buf[16385];size_t n=fread(buf,1,sizeof(buf),stdin);if(n==0||n>16384)return 2;
  CFDataRef data=CFDataCreate(NULL,buf,n);memset(buf,0,sizeof(buf));
  CFMutableDictionaryRef update=CFDictionaryCreateMutable(NULL,0,&kCFTypeDictionaryKeyCallBacks,&kCFTypeDictionaryValueCallBacks);CFDictionarySetValue(update,kSecValueData,data);
  status=SecItemUpdate(q,update);
  if(status==errSecItemNotFound){CFDictionarySetValue(q,kSecValueData,data);CFDictionarySetValue(q,kSecAttrAccessible,kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly);status=SecItemAdd(q,NULL);}
  CFRelease(data);CFRelease(update);if(status!=errSecSuccess){fprintf(stderr,"Keychain status %d\n",(int)status);return 3;}
 }else return 2;
 CFRelease(account);CFRelease(q);return 0;
}
