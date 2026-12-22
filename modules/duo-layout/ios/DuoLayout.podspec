Pod::Spec.new do |s|
  s.name           = 'DuoLayout'
  s.version        = '1.0.0'
  s.summary        = 'Reserved screen regions for iPhone Duo layouts'
  s.description    = 'Exposes the UIKit reserved-region API so JS can lay out around the sensor bar.'
  s.author         = ''
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift,hpp,cpp}"
end
